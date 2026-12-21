#!/usr/bin/env python3
"""remote_slice.py - build an expert-pruned GGUF from a (possibly split, possibly remote) MoE GGUF
by HTTP range requests that fetch only the kept experts' bytes.

Why this works: in GGUF the expert axis of every expert-axis tensor is the LAST ne[] axis, i.e. the
slowest-varying one, so every expert is one contiguous byte run (nbytes / E) of the (quantized) tensor.
Router rows (ffn_gate_inp [n_embd, E]) and the router bias (exp_probs_b [E]) follow the same rule.

Usage (examples):
  python remote_slice.py --repo unsloth/GLM-5.3-Flash-GGUF --quant UD-IQ2_XXS --plan --M 288,144,106,86
  python remote_slice.py --repo unsloth/GLM-5.3-Flash-GGUF --quant UD-IQ2_XXS --keep keep.json --out out.gguf
  python remote_slice.py --src https://host/x/model-00001-of-00004.gguf --keep keep.json --out out.gguf
  python remote_slice.py --src D:\\models\\model-00001-of-00004.gguf --keep keep.json --out out.gguf

keep.json: {"3": [ids...], "4": [ids...], ...}  every layer that has expert tensors (MTP layer included),
all lists of the same length M, M >= expert_used_count, ids unique and in [0, E).
The order of ids IS the new expert order (new expert j = old expert ids[j]).

Resume: data is written into OUT.part at its final offsets, finished jobs are journaled in OUT.part.journal
(job id + crc32). Re-running the same command continues; OUT.part is renamed to OUT only when complete.
"""
import argparse
import concurrent.futures as cf
import hashlib
import http.client
import json
import os
import random
import re
import shutil
import struct
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib

GGUF_PY = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'tools', 'llama.cpp-b12428', 'gguf-py'))
if os.path.isdir(GGUF_PY) and GGUF_PY not in sys.path:
    sys.path.insert(0, GGUF_PY)
from gguf import GGML_QUANT_SIZES, GGMLQuantizationType  # noqa: E402

TOOL_VERSION = 'remote_slice/1'
GGUF_MAGIC = b'GGUF'
# value type -> struct format (fixed size scalars)
SCALAR_FMT = {0: '<B', 1: '<b', 2: '<H', 3: '<h', 4: '<I', 5: '<i', 6: '<f', 7: '<?', 10: '<Q', 11: '<q', 12: '<d'}
INT_FMT = {0: '<B', 1: '<b', 2: '<H', 3: '<h', 4: '<I', 5: '<i', 10: '<Q', 11: '<q'}
T_STRING, T_ARRAY = 8, 9

EXPERT_RE = re.compile(r'^blk\.(\d+)\.(ffn_(?:gate|up|down|gate_up)_exps|ffn_gate_inp|exp_probs_b)\.[A-Za-z_]+$')
SHARD_RE = re.compile(r'^(.*)-(\d{5})-of-(\d{5})\.gguf$')


class Fatal(Exception):
    """Error that must not be retried / must be shown to the user."""


class Transient(Exception):
    pass


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ----------------------------------------------------------------------------------------------
# network accounting + HTTP range client
# ----------------------------------------------------------------------------------------------
class Net:
    def __init__(self):
        self.lock = threading.Lock()
        self.bytes = 0
        self.requests = 0
        self.cap = None

    def add(self, n):
        with self.lock:
            self.bytes += n
            if self.cap is not None and self.bytes > self.cap:
                raise Fatal(f'network budget exceeded: {self.bytes} > {self.cap} bytes')

    def req(self):
        with self.lock:
            self.requests += 1


NET = Net()
STOP = threading.Event()


class HttpCfg:
    def __init__(self, retries=6, backoff=1.0, timeout=60.0, token=None):
        self.retries, self.backoff, self.timeout, self.token = retries, backoff, timeout, token


def _hdrs(url, origin_host, cfg, extra=None):
    h = {'User-Agent': TOOL_VERSION, 'Accept-Encoding': 'identity'}
    host = urllib.parse.urlsplit(url).hostname
    # the token only goes to huggingface.co itself, never to a CDN redirect target
    if cfg.token and host == 'huggingface.co' and host == origin_host:
        h['Authorization'] = 'Bearer ' + cfg.token
    if extra:
        h.update(extra)
    return h


def _open(url, cfg, extra=None, hops=8):
    origin = urllib.parse.urlsplit(url).hostname
    first_resp_headers = None
    for _ in range(hops):
        u = urllib.parse.urlsplit(url)
        C = http.client.HTTPSConnection if u.scheme == 'https' else http.client.HTTPConnection
        conn = C(u.netloc, timeout=cfg.timeout)
        path = (u.path or '/') + ('?' + u.query if u.query else '')
        NET.req()
        try:
            conn.request('GET', path, headers=_hdrs(url, origin, cfg, extra))
            r = conn.getresponse()
        except BaseException:
            conn.close()
            raise
        if first_resp_headers is None:
            first_resp_headers = dict((k.lower(), v) for k, v in r.getheaders())
        if r.status in (301, 302, 303, 307, 308):
            loc = r.getheader('Location')
            conn.close()
            if not loc:
                raise Transient('redirect without Location')
            url = urllib.parse.urljoin(url, loc)
            continue
        return conn, r, url, first_resp_headers
    raise Transient('too many redirects')


def _status_check(r, url):
    st = r.status
    if st in (429, 500, 502, 503, 504, 408):
        ra = r.getheader('Retry-After')
        raise Transient(f'HTTP {st}' + (f' retry-after {ra}' if ra else ''))
    if st == 200:
        raise Fatal(f'server answered 200 (full body) to a Range request for {url}: Range not supported; refusing to use it')
    if st != 206:
        raise Fatal(f'HTTP {st} {r.reason} for {url}')


CR_RE = re.compile(r'^bytes (\d+)-(\d+)/(\d+|\*)$')


def _request_into(url, a, b, buf, cfg, expect_total, expect_commit):
    """Request bytes a..b (inclusive); append received bytes to buf. Raises Transient on cut."""
    want = b - a + 1
    conn, r, _final, first = _open(url, cfg, {'Range': f'bytes={a}-{b}'})
    try:
        _status_check(r, url)
        if expect_commit:
            c = first.get('x-repo-commit')
            if c and c != expect_commit:
                raise Fatal(f'X-Repo-Commit {c} != pinned {expect_commit}')
        ce = r.getheader('Content-Encoding')
        if ce and ce.lower() not in ('identity',):
            raise Fatal(f'unexpected Content-Encoding {ce}')
        m = CR_RE.match(r.getheader('Content-Range') or '')
        if not m:
            raise Fatal(f'206 without valid Content-Range: {r.getheader("Content-Range")!r}')
        ca, cb = int(m.group(1)), int(m.group(2))
        if (ca, cb) != (a, b):
            raise Fatal(f'Content-Range {ca}-{cb} does not match requested {a}-{b}')
        if m.group(3) != '*' and expect_total is not None and int(m.group(3)) != expect_total:
            raise Fatal(f'Content-Range total {m.group(3)} != expected file size {expect_total} (file changed?)')
        got = 0
        while got < want:
            if STOP.is_set():
                raise Fatal('stopped')
            chunk = r.read(min(1 << 20, want - got))
            if not chunk:
                raise Transient(f'connection closed after {got} of {want} bytes')
            buf += chunk
            got += len(chunk)
            NET.add(len(chunk))
        # body must end exactly here
        if r.read(1):
            raise Fatal('server sent more bytes than the requested range')
    finally:
        conn.close()


def fetch_range(url, start, length, cfg, expect_total=None, expect_commit=None):
    """Return exactly `length` bytes at `start`; retries with exponential backoff, continuing after the
    bytes already received. A 200 reply to a Range request is a hard error."""
    buf = bytearray()
    fails = 0
    while len(buf) < length:
        before = len(buf)
        try:
            _request_into(url, start + len(buf), start + length - 1, buf, cfg, expect_total, expect_commit)
        except Fatal:
            raise
        except (Transient, OSError, http.client.HTTPException) as e:
            if len(buf) > before:
                fails = 0
            fails += 1
            if fails > cfg.retries:
                raise Fatal(f'giving up on {url} bytes {start + before}-{start + length - 1} after {fails} failures: {e!r}')
            delay = min(60.0, cfg.backoff * (2 ** (fails - 1))) * (0.5 + random.random())
            log(f'  retry {fails}/{cfg.retries} in {delay:.2f}s ({e!r})')
            time.sleep(delay)
    if len(buf) != length:
        raise Fatal(f'length mismatch: got {len(buf)} wanted {length}')
    return bytes(buf)


def probe_size(url, cfg, expect_commit=None):
    """Size of the remote file via a 1-byte range request; also proves Range support."""
    for attempt in range(cfg.retries + 1):
        try:
            conn, r, _f, first = _open(url, cfg, {'Range': 'bytes=0-0'})
            try:
                _status_check(r, url)
                m = CR_RE.match(r.getheader('Content-Range') or '')
                if not m or m.group(3) == '*':
                    raise Fatal(f'no usable Content-Range from {url}')
                r.read(1)
                NET.add(1)
                c = first.get('x-repo-commit')
                if expect_commit and c and c != expect_commit:
                    raise Fatal(f'X-Repo-Commit {c} != pinned {expect_commit} for {url}')
                return int(m.group(3))
            finally:
                conn.close()
        except Fatal:
            raise
        except (Transient, OSError, http.client.HTTPException) as e:
            if attempt >= cfg.retries:
                raise Fatal(f'probe failed for {url}: {e!r}')
            time.sleep(min(30, cfg.backoff * 2 ** attempt))


def http_json(url, cfg):
    for attempt in range(cfg.retries + 1):
        try:
            req = urllib.request.Request(url, headers=_hdrs(url, urllib.parse.urlsplit(url).hostname, cfg))
            NET.req()
            with urllib.request.urlopen(req, timeout=cfg.timeout) as r:
                data = r.read()
            NET.add(len(data))
            return json.loads(data)
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < cfg.retries:
                time.sleep(min(30, cfg.backoff * 2 ** attempt))
                continue
            raise Fatal(f'HTTP {e.code} for {url}')
        except (OSError, http.client.HTTPException) as e:
            if attempt >= cfg.retries:
                raise Fatal(f'GET {url} failed: {e!r}')
            time.sleep(min(30, cfg.backoff * 2 ** attempt))


# ----------------------------------------------------------------------------------------------
# sources
# ----------------------------------------------------------------------------------------------
class LocalSource:
    def __init__(self, path):
        self.path = path
        self.size = os.path.getsize(path)
        self.name = os.path.basename(path)

    def read(self, off, n):
        with open(self.path, 'rb') as f:
            f.seek(off)
            b = f.read(n)
        if len(b) != n:
            raise Fatal(f'short read from {self.path} at {off}: {len(b)} of {n}')
        return b


class HttpSource:
    def __init__(self, url, cfg, commit=None):
        self.url, self.cfg, self.commit = url, cfg, commit
        self.name = urllib.parse.unquote(urllib.parse.urlsplit(url).path.rsplit('/', 1)[-1])
        self.size = probe_size(url, cfg, commit)

    def read(self, off, n):
        return fetch_range(self.url, off, n, self.cfg, self.size, self.commit)


def derive_shard_names(name_or_url):
    """'a/b-00001-of-00004.gguf' -> list of all 4 shard names/urls (same dir). Non-split -> [x]."""
    base, query = (name_or_url.split('?', 1) + [''])[:2]
    head, _, last = base.rpartition('/')
    m = SHARD_RE.match(last)
    if not m:
        return [name_or_url]
    n = int(m.group(3))
    out = []
    for i in range(1, n + 1):
        nm = f'{m.group(1)}-{i:05d}-of-{n:05d}.gguf'
        out.append((head + '/' if head else '') + nm + ('?' + query if query else ''))
    return out


HF_URL_RE = re.compile(r'^https://huggingface\.co/([^/]+/[^/]+)/resolve/([^/]+)/(.+)$')


def hf_pin(repo, rev, cfg):
    d = http_json(f'https://huggingface.co/api/models/{repo}/revision/{urllib.parse.quote(rev, safe="")}', cfg)
    sha = d.get('sha')
    if not sha or not re.fullmatch(r'[0-9a-f]{40}', sha):
        raise Fatal(f'cannot resolve revision {rev} of {repo}: {d.get("sha")!r}')
    return sha


def hf_list_quant(repo, sha, quant, cfg):
    """shard-1 path of the quant directory (or root file) at the pinned commit."""
    q = urllib.parse.quote
    try:
        ents = http_json(f'https://huggingface.co/api/models/{repo}/tree/{sha}/{q(quant)}', cfg)
    except Fatal:
        ents = []
    files = sorted(e['path'] for e in ents if e.get('type') == 'file' and e['path'].endswith('.gguf'))
    if not files:
        ents = http_json(f'https://huggingface.co/api/models/{repo}/tree/{sha}', cfg)
        files = sorted(e['path'] for e in ents if e.get('type') == 'file' and e['path'].endswith('.gguf') and quant in e['path'] and 'mmproj' not in e['path'])
    if not files:
        raise Fatal(f'no .gguf files for quant {quant!r} in {repo}@{sha}')
    firsts = [f for f in files if '-00001-of-' in f]
    if firsts:
        if len(firsts) > 1:
            raise Fatal(f'several split sets match {quant!r}: {firsts}')
        return firsts[0]
    if len(files) > 1:
        raise Fatal(f'several files match {quant!r}: {files}')
    return files[0]


def open_sources(args, cfg):
    """-> (list of sources, info dict with revision etc.)"""
    info = {}
    if args.repo:
        sha = hf_pin(args.repo, args.revision or 'main', cfg)
        first = hf_list_quant(args.repo, sha, args.quant, cfg)
        urls = [f'https://huggingface.co/{args.repo}/resolve/{sha}/{urllib.parse.quote(p)}' for p in derive_shard_names(first)]
        info.update(repo=args.repo, revision=sha)
        return [HttpSource(u, cfg, sha) for u in urls], info
    src = args.src
    if re.match(r'^https?://', src):
        commit = None
        m = HF_URL_RE.match(src)
        if m:
            repo, rev, path = m.groups()
            sha = rev if re.fullmatch(r'[0-9a-f]{40}', rev) else hf_pin(repo, args.revision or rev, cfg)
            src = f'https://huggingface.co/{repo}/resolve/{sha}/{path}'
            commit = sha
            info.update(repo=repo, revision=sha)
        else:
            if args.revision:
                log('note: --revision ignored for a non-HuggingFace URL')
            info.update(url=src.rsplit('/', 1)[0])
        return [HttpSource(u, cfg, commit) for u in derive_shard_names(src)], info
    names = derive_shard_names(src)
    for n in names:
        if not os.path.isfile(n):
            raise Fatal(f'shard not found: {n}')
    info.update(local=os.path.dirname(os.path.abspath(src)))
    return [LocalSource(n) for n in names], info


# ----------------------------------------------------------------------------------------------
# GGUF header parsing (works on a growing prefix buffer)
# ----------------------------------------------------------------------------------------------
class NeedMore(Exception):
    pass


class Header:
    pass


def parse_header(buf):
    n = len(buf)
    u = struct.unpack_from

    def need(end):
        if end > n:
            raise NeedMore()

    need(24)
    if bytes(buf[:4]) != GGUF_MAGIC:
        raise Fatal('not a GGUF file (bad magic)')
    h = Header()
    h.version, h.n_tensors, h.n_kv = u('<IQQ', buf, 4)
    if h.version not in (2, 3):
        raise Fatal(f'unsupported GGUF version {h.version}')
    pos = 24
    kvs = []  # (key, vtype, start, end, value or None)
    for _ in range(h.n_kv):
        start = pos
        need(pos + 8)
        (kl,) = u('<Q', buf, pos)
        pos += 8
        need(pos + kl + 4)
        key = bytes(buf[pos:pos + kl]).decode('utf-8')
        pos += kl
        (vt,) = u('<I', buf, pos)
        pos += 4
        val = None
        if vt in SCALAR_FMT:
            sz = struct.calcsize(SCALAR_FMT[vt])
            need(pos + sz)
            val = u(SCALAR_FMT[vt], buf, pos)[0]
            pos += sz
        elif vt == T_STRING:
            need(pos + 8)
            (sl,) = u('<Q', buf, pos)
            pos += 8
            need(pos + sl)
            val = bytes(buf[pos:pos + sl]).decode('utf-8', 'replace') if sl < 1 << 16 else None
            pos += sl
        elif vt == T_ARRAY:
            need(pos + 12)
            et, cnt = u('<IQ', buf, pos)
            pos += 12
            if et in SCALAR_FMT:
                pos += struct.calcsize(SCALAR_FMT[et]) * cnt
                need(pos)
            elif et == T_STRING:
                for _i in range(cnt):
                    need(pos + 8)
                    (sl,) = u('<Q', buf, pos)
                    pos += 8 + sl
                need(pos)
            else:
                raise Fatal(f'unsupported array element type {et} in {key}')
        else:
            raise Fatal(f'unsupported value type {vt} in {key}')
        kvs.append((key, vt, start, pos, val))
    h.kv_end = pos
    h.kvs = kvs
    tens = []  # (name, dims, gtype, offset, info_start, info_end)
    for _ in range(h.n_tensors):
        s = pos
        need(pos + 8)
        (nl,) = u('<Q', buf, pos)
        pos += 8
        need(pos + nl + 4)
        name = bytes(buf[pos:pos + nl]).decode('utf-8')
        pos += nl
        (nd,) = u('<I', buf, pos)
        pos += 4
        need(pos + 8 * nd + 12)
        dims = list(u('<' + 'Q' * nd, buf, pos))
        pos += 8 * nd
        gt, off = u('<IQ', buf, pos)
        pos += 12
        tens.append((name, dims, gt, off, s, pos))
    h.tensors = tens
    h.end = pos
    return h


HEADER_FIRST = 1 << 20


def read_header(src, first=None):
    first = first or HEADER_FIRST
    buf = bytearray()
    while True:
        chunk = min(src.size - len(buf), max(first, len(buf)))
        if chunk <= 0:
            raise Fatal(f'{src.name}: header runs past end of file')
        buf += src.read(len(buf), chunk)
        try:
            h = parse_header(buf)
            h.buf = bytes(buf[:h.end])
            return h
        except NeedMore:
            continue


def tensor_nbytes(gtype, dims):
    try:
        qt = GGMLQuantizationType(gtype)
        bs, ts = GGML_QUANT_SIZES[qt]
    except (ValueError, KeyError):
        raise Fatal(f'unknown ggml tensor type {gtype}')
    ne = 1
    for d in dims:
        ne *= d
    if dims[0] % bs:
        raise Fatal(f'row length {dims[0]} not a multiple of block size {bs} for type {qt.name}')
    return ne // bs * ts


def align_up(x, a):
    return (x + a - 1) // a * a


# ----------------------------------------------------------------------------------------------
# model description
# ----------------------------------------------------------------------------------------------
class T:
    __slots__ = ('name', 'dims', 'gtype', 'nbytes', 'shard', 'src_off', 'layer', 'role')


class Model:
    pass


def load_model(sources):
    m = Model()
    m.sources = sources
    m.headers = [read_header(s) for s in sources]
    h0 = m.headers[0]
    kv = {k: (vt, s, e, v) for (k, vt, s, e, v) in h0.kvs}
    m.kv0 = kv
    if 'general.architecture' not in kv:
        raise Fatal('general.architecture missing in shard 1')
    m.arch = kv['general.architecture'][3]
    for key in ('expert_count', 'expert_used_count'):
        if f'{m.arch}.{key}' not in kv:
            raise Fatal(f'{m.arch}.{key} missing')
    m.E = int(kv[f'{m.arch}.expert_count'][3])
    m.used = int(kv[f'{m.arch}.expert_used_count'][3])
    if kv[f'{m.arch}.expert_count'][0] not in INT_FMT:
        raise Fatal('expert_count has a non-integer GGUF type')
    grp = kv.get(f'{m.arch}.expert_group_count')
    m.groups = int(grp[3]) if grp and grp[3] else 1
    m.align = int(kv['general.alignment'][3]) if 'general.alignment' in kv else 32

    # split sanity
    sc = kv.get('split.count')
    if len(sources) > 1 or sc:
        cnt = int(sc[3]) if sc else None
        if cnt is not None and cnt != len(sources):
            raise Fatal(f'split.count={cnt} but {len(sources)} shards were opened')
    m.tensors = []
    seen = set()
    for si, (src, h) in enumerate(zip(sources, m.headers)):
        al = m.align
        data_start = align_up(h.end, al)
        hk = {k: v for (k, _vt, _s, _e, v) in h.kvs}
        if len(sources) > 1 and 'split.no' in hk and int(hk['split.no']) != si:
            raise Fatal(f'{src.name}: split.no={hk["split.no"]} expected {si}')
        infos = []
        for (name, dims, gt, off, _s, _e) in h.tensors:
            if name in seen:
                raise Fatal(f'duplicate tensor {name}')
            seen.add(name)
            t = T()
            t.name, t.dims, t.gtype, t.shard = name, dims, gt, si
            t.nbytes = tensor_nbytes(gt, dims)
            if off % al:
                raise Fatal(f'{name}: offset {off} not aligned to {al}')
            t.src_off = data_start + off
            mm = EXPERT_RE.match(name)
            t.layer, t.role = (int(mm.group(1)), mm.group(2)) if mm else (None, None)
            infos.append(t)
        # layout consistency (catches a wrong type size table)
        ordered = sorted(infos, key=lambda t: t.src_off)
        for a, b in zip(ordered, ordered[1:]):
            gap = b.src_off - (a.src_off + a.nbytes)
            if gap < 0 or gap >= al:
                raise Fatal(f'{src.name}: tensor layout mismatch between {a.name} and {b.name} (gap {gap}); size table wrong?')
        if ordered and ordered[-1].src_off + ordered[-1].nbytes > src.size:
            raise Fatal(f'{src.name}: last tensor runs past end of file (truncated?)')
        m.tensors += infos
    if sum(h.n_tensors for h in m.headers) != len(m.tensors):
        raise Fatal('tensor count mismatch')
    stc = kv.get('split.tensors.count')
    if stc and int(stc[3]) != len(m.tensors):
        raise Fatal(f'split.tensors.count={stc[3]} but {len(m.tensors)} tensors found in the shards')

    # expert-axis detection
    bad = []
    for t in m.tensors:
        if t.role:
            if t.dims[-1] != m.E:
                bad.append(f'{t.name} {t.dims}: last dim != expert_count {m.E}')
            elif t.nbytes % m.E:
                bad.append(f'{t.name}: nbytes {t.nbytes} not divisible by {m.E}')
        elif m.E in t.dims:
            bad.append(f'{t.name} {t.dims}: has a dim == expert_count but is not a known expert tensor')
    if bad:
        raise Fatal('expert-axis tensor problems:\n  ' + '\n  '.join(bad))
    m.layers = sorted({t.layer for t in m.tensors if t.role})
    return m


# ----------------------------------------------------------------------------------------------
# keep.json
# ----------------------------------------------------------------------------------------------
def validate_keep(raw, model):
    if not isinstance(raw, dict) or not raw:
        raise Fatal('keep.json must be a non-empty object {"layer": [expert ids]}')
    keep = {}
    for k, v in raw.items():
        try:
            li = int(k)
        except (TypeError, ValueError):
            raise Fatal(f'keep.json: layer key {k!r} is not an integer')
        if not isinstance(v, list):
            raise Fatal(f'keep.json: layer {k} is not a list')
        for x in v:
            if isinstance(x, bool) or not isinstance(x, int):
                raise Fatal(f'keep.json: layer {k} has non-integer id {x!r}')
        keep[li] = list(v)
    missing = [l for l in model.layers if l not in keep]
    if missing:
        raise Fatal(f'keep.json is missing layers that have expert tensors: {missing} (model layers with experts: {model.layers})')
    extra = [l for l in keep if l not in model.layers]
    if extra:
        log(f'warning: keep.json has layers without expert tensors, ignored: {sorted(extra)}')
    keep = {l: keep[l] for l in model.layers}
    sizes = {l: len(v) for l, v in keep.items()}
    M = sizes[model.layers[0]]
    odd = {l: n for l, n in sizes.items() if n != M}
    if odd:
        raise Fatal(f'all layers must keep the same count M={M} (expert_count is a single GGUF scalar); differing layers: {odd}')
    if M < model.used:
        raise Fatal(f'M={M} < expert_used_count={model.used}')
    if M > model.E:
        raise Fatal(f'M={M} > expert_count={model.E}')
    for l, v in keep.items():
        if len(set(v)) != len(v):
            dup = sorted({x for x in v if v.count(x) > 1})
            raise Fatal(f'layer {l}: duplicate expert ids {dup}')
        bad = [x for x in v if x < 0 or x >= model.E]
        if bad:
            raise Fatal(f'layer {l}: ids out of range [0,{model.E}): {bad[:10]}')
    if model.groups > 1:
        if M % model.groups:
            raise Fatal(f'expert_group_count={model.groups} but M={M} is not divisible by it')
        log(f'warning: expert_group_count={model.groups}: group routing semantics change after pruning')
    return keep, M


# ----------------------------------------------------------------------------------------------
# output layout
# ----------------------------------------------------------------------------------------------
def gstr(s):
    b = s.encode('utf-8')
    return struct.pack('<Q', len(b)) + b


def build_header(model, M, new_dims, total_tensors=None):
    """Return (header bytes padded to alignment, out_tensor_offsets list)."""
    h0 = model.headers[0]
    ec_key = f'{model.arch}.expert_count'
    kept = []
    for (k, vt, s, e, _v) in h0.kvs:
        if k.startswith('split.'):
            continue
        if k == ec_key:
            kept.append(gstr(k) + struct.pack('<I', vt) + struct.pack(INT_FMT[vt], M))
        else:
            kept.append(h0.buf[s:e])
    out = bytearray(GGUF_MAGIC)
    out += struct.pack('<IQQ', h0.version, len(model.tensors), len(kept))
    for b in kept:
        out += b
    off = 0
    offs = []
    for t, dims, nb in new_dims:
        out += gstr(t.name) + struct.pack('<I', len(dims)) + b''.join(struct.pack('<Q', d) for d in dims)
        out += struct.pack('<I', t.gtype) + struct.pack('<Q', off)
        offs.append(off)
        off += align_up(nb, model.align)
    out += b'\0' * (-len(out) % model.align)
    return bytes(out), offs, off


def new_shapes(model, M):
    res = []
    for t in model.tensors:
        if t.role:
            res.append((t, t.dims[:-1] + [M], t.nbytes // model.E * M))
        else:
            res.append((t, list(t.dims), t.nbytes))
    return res


def plan_numbers(model, Ms):
    exp_b = sum(t.nbytes for t in model.tensors if t.role)
    non_b = sum(t.nbytes for t in model.tensors if not t.role)
    out = dict(arch=model.arch, expert_count=model.E, expert_used_count=model.used,
               layers_with_experts=len(model.layers), first_expert_layer=model.layers[0] if model.layers else None,
               last_expert_layer=model.layers[-1] if model.layers else None,
               n_tensors=len(model.tensors), n_shards=len(model.sources),
               source_file_bytes=[s.size for s in model.sources],
               expert_axis_bytes=exp_b, non_expert_bytes=non_b,
               bytes_per_expert_all_layers=exp_b / model.E, alignment=model.align, M={})
    for M in Ms:
        if not model.used <= M <= model.E:
            raise Fatal(f'M={M} outside [{model.used}, {model.E}]')
        nd = new_shapes(model, M)
        hdr, _offs, data = build_header(model, M, nd)
        out['M'][str(M)] = dict(file_bytes=len(hdr) + data, header_bytes=len(hdr),
                                expert_axis_bytes=exp_b // model.E * M, saved_vs_source=sum(s.size for s in model.sources) - (len(hdr) + data))
    return out


class Job:
    __slots__ = ('id', 'shard', 'a', 'b', 'pieces')


def build_pieces(model, keep):
    """-> list of (shard, src_off, len, dst_abs_off) and total size, header"""
    M = len(next(iter(keep.values())))
    nd = new_shapes(model, M)
    hdr, offs, data = build_header(model, M, nd)
    base = len(hdr)
    pieces = []
    for (t, dims, nb), off in zip(nd, offs):
        dst = base + off
        if not t.role:
            pieces.append((t.shard, t.src_off, t.nbytes, dst))
            continue
        per = t.nbytes // model.E
        cur = None
        for j, e in enumerate(keep[t.layer]):
            s, d = t.src_off + e * per, dst + j * per
            if cur and cur[1] + cur[2] == s and cur[3] + cur[2] == d:
                cur[2] += per
            else:
                if cur:
                    pieces.append(tuple(cur))
                cur = [t.shard, s, per, d]
        if cur:
            pieces.append(tuple(cur))
    return hdr, pieces, base + data


def build_jobs(pieces, chunk, max_gap):
    pieces = sorted(pieces, key=lambda p: (p[0], p[1]))
    ranges = []
    cur = None
    for p in pieces:
        if cur and cur[0] == p[0] and p[1] - cur[2] <= max_gap:
            cur[3].append(p)
            cur[2] = max(cur[2], p[1] + p[2])
        else:
            cur = [p[0], p[1], p[1] + p[2], [p]]
            ranges.append(cur)
    jobs = []

    def emit(shard, ps):
        j = Job()
        j.id, j.shard, j.pieces = len(jobs), shard, ps
        j.a = min(p[1] for p in ps)
        j.b = max(p[1] + p[2] for p in ps)
        jobs.append(j)

    for shard, start, end, ps in ranges:
        if end - start <= chunk:
            emit(shard, ps)
            continue
        win_end = start + chunk
        cur_ps = []
        for (sh, s, l, d) in ps:
            while l > 0:
                while s >= win_end:
                    if cur_ps:
                        emit(shard, cur_ps)
                        cur_ps = []
                    win_end += chunk
                take = min(l, win_end - s)
                cur_ps.append((sh, s, take, d))
                s += take
                d += take
                l -= take
        if cur_ps:
            emit(shard, cur_ps)
    return jobs


# ----------------------------------------------------------------------------------------------
# execution with resume
# ----------------------------------------------------------------------------------------------
def plan_fingerprint(model, info, keep, M, chunk, max_gap):
    h = hashlib.sha256()
    h.update(json.dumps(dict(v=TOOL_VERSION, info=info, M=M, chunk=chunk, gap=max_gap,
                             shards=[(s.name, s.size) for s in model.sources],
                             keep={str(k): v for k, v in sorted(keep.items())}), sort_keys=True).encode())
    for hd in model.headers:
        h.update(hashlib.sha256(hd.buf).digest())
    return h.hexdigest()


def job_crc_from_file(f, job):
    c = 0
    for (_sh, _s, l, d) in job.pieces:
        f.seek(d)
        b = f.read(l)
        if len(b) != l:
            return None
        c = zlib.crc32(b, c)
    return c


def fmt_gb(n):
    return f'{n / 1e9:.2f} GB'


def run_slice(model, sources, info, keep, M, out_path, args, cfg):
    hdr, pieces, total = build_pieces(model, keep)
    jobs = build_jobs(pieces, int(args.chunk_mb * 1048576), args.max_gap)
    need_bytes = sum(j.b - j.a for j in jobs)
    waste = need_bytes - sum(p[2] for p in pieces)
    fp = plan_fingerprint(model, info, keep, M, int(args.chunk_mb * 1048576), args.max_gap)
    log(f'output {fmt_gb(total)}; {len(pieces)} pieces -> {len(jobs)} range jobs, {fmt_gb(need_bytes)} to fetch (gap waste {waste} B)')

    part, jpath = out_path + '.part', out_path + '.part.journal'
    if os.path.exists(out_path) and not args.force:
        raise Fatal(f'{out_path} exists (use --force to replace)')
    if args.restart:
        for p in (part, jpath):
            if os.path.exists(p):
                os.remove(p)

    done = {}
    if os.path.exists(part) and os.path.exists(jpath):
        with open(jpath, 'r') as jf:
            lines = jf.read().split('\n')
        if not lines or not lines[0].startswith('FP ') or lines[0][3:] != fp:
            raise Fatal(f'{part} belongs to a different plan/revision/keep set; use --restart to discard it')
        for ln in lines[1:]:
            p = ln.split()
            if len(p) == 2 and p[0].isdigit() and len(p[1]) == 8 and int(p[0]) < len(jobs):
                try:
                    done[int(p[0])] = int(p[1], 16)
                except ValueError:
                    pass  # torn last line
    elif os.path.exists(part) or os.path.exists(jpath):
        for p in (part, jpath):
            if os.path.exists(p):
                os.remove(p)

    # disk space (the part file is preallocated to its full size)
    cur_size = os.path.getsize(part) if os.path.exists(part) else 0
    free = shutil.disk_usage(os.path.dirname(os.path.abspath(out_path)) or '.').free
    need_free = max(0, total - cur_size) + int(args.free_margin_gb * 1e9)
    if free < need_free:
        raise Fatal(f'not enough disk space: need {fmt_gb(need_free)} (incl. {args.free_margin_gb} GB margin), free {fmt_gb(free)}')

    if not os.path.exists(part):
        open(part, 'wb').close()
    f = open(part, 'r+b')
    f.truncate(total)
    f.seek(0)
    f.write(hdr)
    f.flush()

    if done and args.verify_resume:
        bad = 0
        for jid in list(done):
            if job_crc_from_file(f, jobs[jid]) != done[jid]:
                del done[jid]
                bad += 1
        log(f'resume: {len(done)} jobs intact, {bad} failed crc check and will be re-fetched')
    else:
        log(f'resume: {len(done)} jobs already done')

    jf = open(jpath, 'w')  # rewrite journal with the verified set
    jf.write('FP ' + fp + '\n')
    for jid, c in sorted(done.items()):
        jf.write(f'{jid} {c:08x}\n')
    jf.flush()
    os.fsync(jf.fileno())

    todo = [j for j in jobs if j.id not in done]
    todo_bytes = sum(j.b - j.a for j in todo)
    lock = threading.Lock()
    state = dict(bytes=0, jobs=0, t0=time.time(), last=0.0)
    STOP.clear()

    def work(job):
        src = sources[job.shard]
        data = src.read(job.a, job.b - job.a)
        if len(data) != job.b - job.a:
            raise Fatal('length mismatch')
        mv = memoryview(data)
        crc = 0
        with lock:
            for (_sh, s, l, d) in job.pieces:
                piece = mv[s - job.a:s - job.a + l]
                f.seek(d)
                f.write(piece)
                crc = zlib.crc32(piece, crc)
            f.flush()
            os.fsync(f.fileno())
            jf.write(f'{job.id} {crc:08x}\n')
            jf.flush()
            state['bytes'] += len(data)
            state['jobs'] += 1
            now = time.time()
            if now - state['last'] > 5:
                state['last'] = now
                el = now - state['t0']
                log(f'  {state["jobs"]}/{len(todo)} jobs  {fmt_gb(state["bytes"])}/{fmt_gb(todo_bytes)}  {state["bytes"] / el / 1e6:.1f} MB/s')

    err = None
    if todo:
        with cf.ThreadPoolExecutor(max_workers=args.workers) as ex:
            pending = set()
            it = iter(todo)
            try:
                while True:
                    while len(pending) < args.workers:
                        j = next(it, None)
                        if j is None:
                            break
                        pending.add(ex.submit(work, j))
                    if not pending:
                        break
                    d, pending = cf.wait(pending, return_when=cf.FIRST_COMPLETED)
                    for fu in d:
                        fu.result()
            except BaseException as e:
                err = e
                STOP.set()
                for fu in pending:
                    fu.cancel()
        if err is not None:
            jf.close()
            f.close()
            if isinstance(err, Fatal):
                raise Fatal(f'{err}  (progress kept in {part}; re-run the same command to resume)')
            raise err
    jf.close()
    f.flush()
    os.fsync(f.fileno())
    f.close()
    if os.path.getsize(part) != total:
        raise Fatal(f'final size {os.path.getsize(part)} != expected {total}')
    os.replace(part, out_path)
    try:
        os.remove(jpath)
    except OSError:
        pass
    log(f'done: {out_path} ({fmt_gb(total)}), fetched {fmt_gb(state["bytes"])} this run, network total {NET.bytes} B in {NET.requests} requests')
    return total


def verify_output(path, model, M):
    """Re-parse the finished output with our parser and check structure against the source."""
    size = os.path.getsize(path)
    with open(path, 'rb') as fh:
        head = fh.read(min(size, max(len(model.headers[0].buf) + 4096, 1 << 22)))
    while True:
        try:
            h = parse_header(head)
            break
        except NeedMore:
            with open(path, 'rb') as fh:
                head = fh.read(min(size, len(head) * 2))
            if len(head) >= size:
                raise Fatal('output header truncated')
    kv = {k: v for (k, _t, _s, _e, v) in h.kvs}
    if any(k.startswith('split.') for k in kv):
        raise Fatal('output still has split.* keys')
    if kv[f'{model.arch}.expert_count'] != M:
        raise Fatal('output expert_count wrong')
    if h.n_tensors != len(model.tensors):
        raise Fatal('output tensor count wrong')
    data_start = align_up(h.end, model.align)
    end = 0
    for (name, dims, gt, off, _s, _e) in h.tensors:
        end = max(end, data_start + off + tensor_nbytes(gt, dims))
    if align_up(end, model.align) != size:
        raise Fatal(f'output size {size} != end of last tensor {end}')
    return True


# ----------------------------------------------------------------------------------------------
# CLI
# ----------------------------------------------------------------------------------------------
def print_plan(model, plan, show_tensors, info):
    L = lambda *a: print(*a)
    L(f'source: {info}')
    L(f'arch {plan["arch"]}  experts E={plan["expert_count"]} used={plan["expert_used_count"]}  '
      f'expert layers {plan["layers_with_experts"]} ({plan["first_expert_layer"]}..{plan["last_expert_layer"]})  '
      f'tensors {plan["n_tensors"]} in {plan["n_shards"]} shard(s)')
    L(f'total expert-axis bytes     : {plan["expert_axis_bytes"]:>16,}  ({fmt_gb(plan["expert_axis_bytes"])})')
    L(f'non-expert tensor bytes     : {plan["non_expert_bytes"]:>16,}  ({fmt_gb(plan["non_expert_bytes"])})')
    L(f'bytes per expert (all layers): {plan["bytes_per_expert_all_layers"]:>15,.0f}  ({plan["bytes_per_expert_all_layers"] / 1e6:.2f} MB)')
    for M, r in plan['M'].items():
        L(f'M={M:>4}: output file {r["file_bytes"]:>16,} B ({fmt_gb(r["file_bytes"])})  header {r["header_bytes"]:,} B  expert-axis {fmt_gb(r["expert_axis_bytes"])}')
    if show_tensors:
        seen = {}
        for t in model.tensors:
            if t.role:
                seen.setdefault(t.role, []).append(t)
        for role, ts in seen.items():
            L(f'  {role}: {len(ts)} tensors, layers {ts[0].layer}..{ts[-1].layer}')
            for t in (ts[0], ts[-1]) if len(ts) > 1 else ts:
                L(f'      {t.name} dims(ne)={t.dims} type={GGMLQuantizationType(t.gtype).name} bytes={t.nbytes}')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--src', help='local path or URL of shard 1 (or of a single non-split GGUF)')
    ap.add_argument('--repo', help='HuggingFace repo id, e.g. unsloth/GLM-5.3-Flash-GGUF')
    ap.add_argument('--quant', help='quant directory/name inside the repo, e.g. UD-IQ2_XXS')
    ap.add_argument('--revision', help='HF revision (branch/tag/sha); resolved ONCE to a commit sha that is used for every shard')
    ap.add_argument('--keep', help='keep.json')
    ap.add_argument('--out', help='output GGUF path')
    ap.add_argument('--plan', action='store_true', help='headers only; print sizes; write nothing large')
    ap.add_argument('--M', help='comma list of kept-expert counts for --plan (default: from --keep)')
    ap.add_argument('--plan-json', help='write the plan numbers to this json file')
    ap.add_argument('--show-tensors', action='store_true')
    ap.add_argument('--workers', type=int, default=6)
    ap.add_argument('--chunk-mb', type=float, default=16, help='max bytes per request/job in MiB (memory ~ workers*chunk)')
    ap.add_argument('--max-gap', type=int, default=65536, help='merge ranges separated by <= this many bytes (alignment padding)')
    ap.add_argument('--retries', type=int, default=6)
    ap.add_argument('--backoff', type=float, default=1.0)
    ap.add_argument('--timeout', type=float, default=60.0)
    ap.add_argument('--free-margin-gb', type=float, default=1.0)
    ap.add_argument('--net-cap-mb', type=float, help='abort if more than this many MB are received')
    ap.add_argument('--restart', action='store_true', help='discard an existing OUT.part')
    ap.add_argument('--force', action='store_true', help='overwrite an existing OUT')
    ap.add_argument('--no-verify-resume', dest='verify_resume', action='store_false')
    ap.add_argument('--no-verify-output', dest='verify_output', action='store_false')
    args = ap.parse_args(argv)
    STOP.clear()
    try:
        if bool(args.src) == bool(args.repo):
            raise Fatal('give exactly one of --src or --repo')
        if args.repo and not args.quant:
            raise Fatal('--repo needs --quant')
        if not args.plan and not (args.keep and args.out):
            raise Fatal('--keep and --out are required unless --plan')
        if args.plan and not (args.M or args.keep):
            raise Fatal('--plan needs --M and/or --keep')
        if args.net_cap_mb:
            NET.cap = int(args.net_cap_mb * 1e6)
        cfg = HttpCfg(args.retries, args.backoff, args.timeout, os.environ.get('HF_TOKEN'))
        # validate keep.json before touching the network where possible (syntax only; semantic check needs the model)
        raw_keep = None
        if args.keep:
            try:
                with open(args.keep, 'r', encoding='utf-8') as kf:
                    raw_keep = json.load(kf)
            except (OSError, ValueError) as e:
                raise Fatal(f'cannot read keep.json: {e}')
        sources, info = open_sources(args, cfg)
        model = load_model(sources)
        log(f'{model.arch}: E={model.E} used={model.used}, {len(model.tensors)} tensors, expert layers {model.layers[:2]}..{model.layers[-1:]}, '
            f'{len(sources)} shard(s); header bytes received so far {NET.bytes}')
        keep, M = (None, None)
        if raw_keep is not None:
            keep, M = validate_keep(raw_keep, model)
        if args.plan:
            Ms = [int(x) for x in args.M.split(',')] if args.M else [M]
            plan = plan_numbers(model, Ms)
            plan['source'] = info
            plan['network_bytes'] = NET.bytes
            print_plan(model, plan, True if args.show_tensors else False, info)
            print(f'network used: {NET.bytes:,} B in {NET.requests} requests')
            if args.plan_json:
                with open(args.plan_json, 'w') as pf:
                    json.dump(plan, pf, indent=1)
            return 0
        run_slice(model, sources, info, keep, M, args.out, args, cfg)
        if args.verify_output:
            verify_output(args.out, model, M)
            log('output header re-parsed OK')
        return 0
    except Fatal as e:
        print(f'ERROR: {e}', file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print('interrupted; re-run the same command to resume', file=sys.stderr)
        return 130


if __name__ == '__main__':
    sys.exit(main())
