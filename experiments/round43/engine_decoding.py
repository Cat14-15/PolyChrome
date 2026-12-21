"""Engine-aware decoding (round 43, A+ prototype).

The Roslyn service (engine_index) answers two questions about partially generated C#:
  * members:  after `expr.`, which member names exist on the receiver's real type?
  * resolve:  is the identifier used as `X.` / `X(` resolvable at this position?

EngineConstraint.validate(prev_text, piece) says whether appending `piece` (one decoded token)
to `prev_text` keeps every member name a valid prefix of a real member and every referenced
receiver/call identifier resolvable. EngineAwareGreedy wraps this as a transformers
LogitsProcessor: candidates are tried in descending logit order and the first valid one wins.
Nothing here judges logic; it only blocks names that cannot compile.
"""
from __future__ import annotations

import json
import pathlib
import subprocess
import time

HERE = pathlib.Path(__file__).resolve().parent
SERVICE = HERE / "engine_index" / "bin" / "Release" / "net10.0" / "EngineIndex.exe"
UNITY = r"C:\Program Files\Unity\Hub\Editor\6000.5.0f1\Editor"

CSHARP_KEYWORDS = set("""
abstract as base bool break byte case catch char checked class const continue decimal default delegate do double
else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is
lock long namespace new null object operator out override params private protected public readonly ref return sbyte
sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe
ushort using virtual void volatile while var nameof when yield await async get set value where select from let
""".split())


def is_ident_char(c: str) -> bool:
    return c.isalnum() or c == "_"


class EngineIndex:
    """Line-oriented JSON client for the Roslyn service, with per-text caching."""

    def __init__(self, files: dict[str, str] | None = None, unity: str = UNITY):
        self.proc = subprocess.Popen([str(SERVICE)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.PIPE, text=True, encoding="utf-8")
        self.cache: dict[tuple, dict] = {}
        self.calls = 0
        self.seconds = 0.0
        ready = self._send({"op": "init", "unity": unity, "files": files or {}})
        if ready.get("status") != "ready":
            raise RuntimeError(f"engine index init failed: {ready}")

    def _send(self, req: dict) -> dict:
        t = time.perf_counter()
        self.proc.stdin.write(json.dumps(req, ensure_ascii=False) + "\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        self.calls += 1
        self.seconds += time.perf_counter() - t
        if not line:
            raise RuntimeError("engine index exited: " + self.proc.stderr.read())
        resp = json.loads(line)
        if "error" in resp:
            raise RuntimeError(f"engine index error: {resp['error']}")
        return resp

    def members(self, path: str, text: str) -> dict:
        key = ("m", path, text)
        if key not in self.cache:
            r = self._send({"op": "members", "path": path, "text": text})
            if r.get("status") == "constrained":
                r["member_set"] = set(r["members"])
            self.cache[key] = r
        return self.cache[key]

    def resolve(self, path: str, text: str, end: int) -> dict:
        key = ("r", path, text[:end], text[end:end + 1])
        if key not in self.cache:
            self.cache[key] = self._send({"op": "resolve", "path": path, "text": text, "end": end})
        return self.cache[key]

    def close(self):
        if self.proc.poll() is None:
            self.proc.stdin.close()
            self.proc.wait(timeout=10)


class Lexer:
    """Incremental C# lexer that only tracks whether a character is code (vs string/char/comment)."""

    def __init__(self):
        self.state = "code"   # code | line_comment | block_comment | string | verbatim | char
        self.prev = ""
        self.escape = False

    def copy(self) -> "Lexer":
        other = Lexer()
        other.state, other.prev, other.escape = self.state, self.prev, self.escape
        return other

    def feed(self, text: str) -> list[bool]:
        """Return a code mask for each character of text and advance state."""
        mask = []
        for c in text:
            s = self.state
            if s == "code":
                if self.prev == "/" and c == "/":
                    self.state = "line_comment"
                    if mask:
                        mask[-1] = False
                    mask.append(False)
                elif self.prev == "/" and c == "*":
                    self.state = "block_comment"
                    if mask:
                        mask[-1] = False
                    mask.append(False)
                    c = ""  # do not let '*' close the comment immediately
                elif c == '"':
                    self.state = "verbatim" if self.prev == "@" else "string"
                    mask.append(False)
                elif c == "'":
                    self.state = "char"
                    mask.append(False)
                else:
                    mask.append(True)
            elif s == "line_comment":
                mask.append(False)
                if c == "\n":
                    self.state = "code"
            elif s == "block_comment":
                mask.append(False)
                if self.prev == "*" and c == "/":
                    self.state = "code"
                    c = ""
            elif s in ("string", "char"):
                mask.append(False)
                if self.escape:
                    self.escape = False
                elif c == "\\":
                    self.escape = True
                elif (c == '"' and s == "string") or (c == "'" and s == "char") or c == "\n":
                    self.state = "code"
            elif s == "verbatim":
                mask.append(False)
                if c == '"':
                    self.state = "code"  # doubled "" re-enters verbatim on the next quote; acceptable for a prototype
            self.prev = c
        return mask


class EngineConstraint:
    """Validates appended text against the engine index. `prefix` is the file text before generation."""

    def __init__(self, index: EngineIndex, path: str, prefix: str):
        self.index, self.path, self.prefix = index, path, prefix
        self.blocked: list[dict] = []
        self._lex_cache: dict[int, tuple[Lexer, list[bool]]] = {}
        lex = Lexer()
        mask = lex.feed(prefix)
        self._base = (lex, mask)

    def _mask_for(self, generated: str) -> tuple[Lexer, list[bool]]:
        """Code mask for prefix+generated, extended incrementally from the longest cached length."""
        n = len(generated)
        if n in self._lex_cache:
            return self._lex_cache[n]
        best = max((k for k in self._lex_cache if k <= n), default=None)
        lex, mask = self._lex_cache[best] if best is not None else self._base
        lex = lex.copy()
        mask = mask + lex.feed(generated[best or 0:])
        self._lex_cache[n] = (lex, mask)
        return lex, mask

    def validate(self, generated: str, piece: str) -> tuple[bool, str]:
        """Can `piece` be appended to `generated`? Returns (ok, reason)."""
        if not piece:
            return True, ""
        full_gen = generated + piece
        lex, base_mask = self._mask_for(generated)
        mask = base_mask + lex.copy().feed(piece)
        text = self.prefix + full_gen
        start = len(self.prefix) + len(generated)  # first new character
        n = len(text)

        # Walk identifier runs that touch the new characters.
        i = start
        while i > 0 and is_ident_char(text[i - 1]) and mask[i - 1]:
            i -= 1
        while i < n:
            if not (is_ident_char(text[i]) and mask[i]) or (text[i].isdigit() and (i == 0 or not is_ident_char(text[i - 1]))):
                if text[i].isdigit():  # skip numeric literal like 1.5f
                    while i < n and (is_ident_char(text[i]) or text[i] == "."):
                        i += 1
                    continue
                # A '.' or '(' typed after a closing ')' / ']' / '>' receiver is handled via members op on the next ident.
                i += 1
                continue
            j = i
            while j < n and is_ident_char(text[j]) and mask[j]:
                j += 1
            ident = text[i:j]
            complete = j < n
            before = text[i - 1] if i > 0 else ""
            # Member name after a dot: must be a prefix of (or exactly) a real member.
            if before == "." and mask[i - 1] and i - 2 >= 0:
                r = self.index.members(self.path, text[:i])
                if r["status"] == "unresolved":
                    return False, f"unresolved receiver {r['receiver']}"
                if r["status"] == "constrained":
                    names = r["member_set"]
                    if complete:
                        if ident not in names:
                            return False, f"{r['receiver']} has no member {ident}"
                    elif not any(m.startswith(ident) for m in names):
                        return False, f"no member of {r['receiver']} starts with {ident}"
            # Receiver / call identifier: must resolve when followed by '.' or '(' that is new text.
            elif complete and j >= start and text[j] in ".(" and mask[j] and ident not in CSHARP_KEYWORDS:
                r = self.index.resolve(self.path, text[:j + 1], j)
                if r["status"] == "unresolved":
                    return False, f"unresolved identifier {ident}"
            i = j
        # A dot just typed right after an unresolvable receiver ending at the dot.
        return True, ""


class EngineAwareGreedy:
    """transformers LogitsProcessor: greedy decoding restricted to engine-valid tokens.

    Tries the top `top_k` candidates in logit order; if none is valid, falls back to the
    unconstrained argmax and records it. Constraint applies only inside the code region
    (until a closing ``` fence appears in the generated text).
    """

    def __init__(self, tokenizer, constraint: EngineConstraint, prompt_len: int, top_k: int = 64):
        self.tok, self.constraint, self.prompt_len, self.top_k = tokenizer, constraint, prompt_len, top_k
        self.piece_cache: dict[int, str] = {}
        self.events: list[dict] = []
        self.steps = 0
        self.seconds = 0.0

    def _piece(self, generated_ids: list[int], token_id: int, generated_text: str) -> str:
        # Decode with the new token appended so multi-byte/space handling matches the tokenizer.
        return self.tok.decode(generated_ids + [token_id], skip_special_tokens=True)[len(generated_text):]

    def __call__(self, input_ids, scores):
        import torch
        t = time.perf_counter()
        self.steps += 1
        ids = input_ids[0, self.prompt_len:].tolist()
        generated = self.tok.decode(ids, skip_special_tokens=True)
        if "```" in generated:
            return scores
        order = torch.topk(scores[0], self.top_k).indices.tolist()
        chosen, rejected = None, []
        for tid in order:
            piece = self._piece(ids, tid, generated)
            ok, reason = self.constraint.validate(generated, piece)
            if ok:
                chosen = tid
                break
            rejected.append({"token": piece, "reason": reason})
        if rejected:
            self.events.append({"step": self.steps, "rejected": rejected[:5], "n_rejected": len(rejected),
                                "chosen": None if chosen is None else self._piece(ids, chosen, generated),
                                "fallback": chosen is None})
        if chosen is None:
            chosen = order[0]
        mask = torch.full_like(scores, float("-inf"))
        mask[0, chosen] = 0.0
        self.seconds += time.perf_counter() - t
        return scores + mask
