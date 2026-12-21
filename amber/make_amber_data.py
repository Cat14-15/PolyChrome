"""Builds Amber training data (amber/data/amber_train.jsonl) and checks every record.

Nothing here is written by a model. Each record is either
  * hand-written with a rule that can be checked by code (greetings: short, no off-topic words; arithmetic: recomputed;
    code: executed against a test; translations/rewrites: fixed, reviewed pairs), or
  * built from a real stored web-search result (search_cache.json): the answer sentence is only kept if the result text
    contains the evidence, and the cited address is one of the addresses in that result.
Training prompts must not equal any evaluation prompt (candidates.json / candidates_v2.json).
Run:  python make_amber_data.py
"""
import hashlib, json, pathlib, random, re, subprocess, sys

HERE = pathlib.Path(__file__).parent
APP = HERE.parent / "app"
rnd = random.Random(20261118)

# ---- prompts the app really uses (taken from the app source so training matches inference) ----
heads_js = (APP / "heads.js").read_text(encoding="utf8")
AMBER_SYSTEM = json.loads(subprocess.check_output(
    ["node", "-e", "console.log(JSON.stringify(require('./heads').HEADS.amber.system))"], cwd=APP, encoding="utf8"))
AMBER_POLICY = json.loads(subprocess.check_output(
    ["node", "-e", "console.log(JSON.stringify(require('./amber').POLICY))"], cwd=APP, encoding="utf8"))
amber_js = (APP / "amber.js").read_text(encoding="utf8")
for needle in ["한 단어(SEARCH 또는 DIRECT)로만 답하세요.", "검색어:", "[안내] 위 결과에 답이 있으면"]:
    assert needle in amber_js, f"amber.js changed, update the generator: {needle}"
TOOL_NOTE = "\n\n[안내] 위 결과에 답이 있으면 그 내용만 사용해 답하고 출처 주소를 적으세요. 없으면 지어내지 말고 \"찾지 못했습니다\"라고 답하세요."


def gate_prompt(text):
    return f"""다음 요청에 답하려면 웹 검색이 필요한지 판단하세요.
- SEARCH: 연도, 날짜, 숫자, 인물, 사건, 정의, 최신 정보 등 사실 확인이 필요한 질문
- DIRECT: 인사, 잡담, 감사, 계산, 번역, 문장 다듬기, 코드 작성·설명, 자기소개, 농담
요청: {text[:500]}
한 단어(SEARCH 또는 DIRECT)로만 답하세요."""


def query_prompt(text):
    return f"""다음 질문에 답하기 위해 위키백과에서 검색할 핵심 검색어를 한 줄로만 쓰세요. 질문 문장을 그대로 쓰지 말고 핵심 명사 위주로 2~4단어로 쓰세요.
질문: {text[:300]}
검색어:"""


records = []


def add(kind, messages, **extra):
    records.append({"kind": kind, "messages": messages, **extra})


U = lambda c: {"role": "user", "content": c}
A = lambda c: {"role": "assistant", "content": c}
S = lambda c: {"role": "system", "content": c}

OFF = re.compile(r"Unity|유니티|C#|AI 모델|모델링|최적화|메모리|Rigidbody|flex|HTML|코드를")

# ------------------------------------------------------------------ 1. greetings / small talk
smalltalk = [
    ("안녕 반가워~", ["안녕하세요! 무엇을 도와드릴까요?", "안녕하세요!", "안녕하세요. 필요한 게 있으면 말씀해 주세요."]),
    ("안녕하세요 처음 왔어요", ["안녕하세요! 무엇을 도와드릴까요?", "어서 오세요. 어떻게 도와드릴까요?"]),
    ("여보세요", ["네, 말씀하세요."]),
    ("하이", ["안녕하세요! 무엇을 도와드릴까요?"]),
    ("헬로", ["안녕하세요! 필요한 걸 말씀해 주세요."]),
    ("방가", ["반갑습니다! 무엇을 도와드릴까요?"]),
    ("만나서 반갑습니다", ["저도 반갑습니다. 무엇을 도와드릴까요?"]),
    ("좋은 저녁이에요", ["좋은 저녁입니다. 무엇을 도와드릴까요?"]),
    ("점심 먹었어?", ["저는 AI라 식사는 하지 않지만, 물어봐 주셔서 고마워요. 필요한 게 있으신가요?"]),
    ("고마워요 정말", ["천만에요. 더 필요한 게 있으면 말씀해 주세요.", "도움이 되어 기쁩니다."]),
    ("감사해요", ["천만에요!", "도움이 되어 기쁩니다. 또 필요하면 말씀해 주세요."]),
    ("땡큐", ["천만에요!"]),
    ("덕분에 해결했어", ["잘 해결되어 다행입니다!", "다행이네요. 또 필요하면 말씀해 주세요."]),
    ("오늘 힘들었어", ["고생하셨어요. 잠깐 쉬어 가세요. 이야기하고 싶으면 들어드릴게요."]),
    ("심심해", ["그럴 때 있죠. 가벼운 이야기나 퀴즈 어떠세요?"]),
    ("그럼 이만 갈게요", ["안녕히 가세요!"]),
    ("나 갈게", ["네, 안녕히 가세요. 또 필요하면 불러 주세요."]),
    ("굿나잇", ["안녕히 주무세요."]),
    ("너 누구야?", ["저는 Polychrome Amber입니다. 일반 대화와 질문 답변, 웹 조사를 돕습니다."]),
    ("자기소개 좀 해줄래?", ["저는 Polychrome Amber입니다. 일반 대화, 질문 답변, 웹 조사를 돕는 로컬 어시스턴트예요."]),
    ("뭐 할 수 있어?", ["일반 대화, 글 다듬기, 번역, 간단한 계산과 코드 설명, 웹 검색으로 사실 확인을 할 수 있어요."]),
    ("ㅋㅋㅋ", ["ㅎㅎ 재밌으셨나요?"]),
    ("ㅇㅋ", ["네!"]),
    ("응", ["네, 알겠습니다."]),
    ("아니", ["네, 말씀해 주세요."]),
    ("미안해", ["괜찮아요. 신경 쓰지 마세요."]),
    ("오늘도 수고하셨어요", ["감사합니다. 수고하셨어요!"]),
    ("테스트", ["네, 잘 들립니다. 무엇을 도와드릴까요?"]),
]
for q, outs in smalltalk:
    for o in outs:
        add("smalltalk", [S(AMBER_SYSTEM), U(q), A(o)], max=80)

# ------------------------------------------------------------------ 2. the same after an unrelated technical turn
histories = [
    [U("Unity에서 오브젝트를 회전시키는 코드를 알려줘."), A("`transform.Rotate(0, 90 * Time.deltaTime, 0);`를 Update에서 호출하면 초당 90도로 회전합니다.")],
    [U("C#에서 리스트를 정렬하는 법 알려줘."), A("`list.Sort();`로 정렬합니다. 조건이 있으면 `list.Sort((a, b) => a.CompareTo(b));`를 쓰세요.")],
    [U("HTML에서 이미지에 링크 거는 법 알려줘."), A("`<a href=\"주소\"><img src=\"그림.png\" alt=\"설명\"></a>`처럼 img를 a로 감싸면 됩니다.")],
    [U("CSS로 글자를 가운데 정렬하려면?"), A("`text-align: center;`를 주면 됩니다.")],
    [U("Unity에서 메모리를 줄이는 방법이 뭐야?"), A("오브젝트 풀링으로 생성·삭제를 줄이고, 큰 텍스처는 압축하며, 쓰지 않는 에셋은 Resources.UnloadUnusedAssets로 비우세요.")],
    [U("파이썬에서 파일 읽는 법 알려줘."), A("`with open('a.txt', encoding='utf-8') as f: text = f.read()`로 읽습니다.")],
    [U("Unreal에서 액터를 스폰하는 법은?"), A("`GetWorld()->SpawnActor<AMyActor>(Location, Rotation);`로 스폰합니다.")],
]
follow = [
    ("안녕 반가워", ["안녕하세요! 무엇을 도와드릴까요?", "안녕하세요!"]),
    ("안녕하세요 또 왔어요", ["안녕하세요! 무엇을 도와드릴까요?"]),
    ("고마워 진짜", ["천만에요. 더 필요한 게 있으면 말씀해 주세요.", "도움이 되어 기쁩니다."]),
    ("감사해요", ["천만에요!"]),
    ("오늘도 수고했어요", ["감사합니다. 또 필요하면 말씀해 주세요."]),
    ("이만 갈게", ["안녕히 가세요!"]),
    ("하이", ["안녕하세요!"]),
    ("됐어 이제 괜찮아", ["네, 도움이 필요하면 언제든 말씀해 주세요."]),
    ("오 해결됐다", ["잘 해결되어 다행입니다!"]),
    ("좋아 알겠어", ["네, 또 궁금한 게 있으면 말씀해 주세요."]),
    ("굿모닝", ["좋은 아침입니다!"]),
    ("땡큐 베리마치", ["천만에요!"]),
]
for h in histories:
    for q, outs in follow:
        if rnd.random() < 0.8:
            add("smalltalk_after_task", [S(AMBER_SYSTEM)] + h + [U(q), A(rnd.choice(outs))], max=80)

# ------------------------------------------------------------------ 3. arithmetic (recomputed)
arith = []
for _ in range(60):
    a, b = rnd.randint(2, 99), rnd.randint(2, 99)
    op = rnd.choice("+-*/^")
    if op == "+": q, v = rnd.choice([f"{a} 더하기 {b}는?", f"{a}+{b}", f"{a}에 {b}를 더하면?"]), a + b
    elif op == "-":
        a, b = max(a, b), min(a, b); q, v = rnd.choice([f"{a} 빼기 {b}는?", f"{a}-{b}", f"{a}에서 {b}를 빼면?"]), a - b
    elif op == "*": q, v = rnd.choice([f"{a} 곱하기 {b}는?", f"{a}×{b}", f"{a}에 {b}를 곱하면 얼마야?"]), a * b
    elif op == "/":
        b = rnd.randint(2, 12); a = b * rnd.randint(2, 30); q, v = rnd.choice([f"{a} 나누기 {b}는?", f"{a}를 {b}로 나누면?"]), a // b
    else:
        b = None; a = rnd.randint(2, 30); q, v = f"{a}의 제곱은?", a * a
    arith.append((q, v))
seen_q = set()
for q, v in arith:
    if q in seen_q: continue
    seen_q.add(q)
    add("arithmetic", [S(AMBER_SYSTEM), U(q), A(rnd.choice([f"{v}입니다.", f"답은 {v}입니다."]))], expect=v, max=40)

# ------------------------------------------------------------------ 4. translation / rewrite / small writing (fixed pairs)
pairs = [
    ("'좋은 아침입니다'를 영어로 번역해줘.", "Good morning."),
    ("'고맙습니다'를 영어로 번역해줘.", "Thank you."),
    ("'어디에 있어요?'를 영어로 번역해줘.", "Where are you?"),
    ("'도와주세요'를 영어로 번역해줘.", "Please help me."),
    ("'Nice to meet you'를 한국어로 번역해줘.", "만나서 반갑습니다."),
    ("'How are you?'를 한국어로 번역해줘.", "잘 지내세요?"),
    ("'See you tomorrow'를 한국어로 번역해줘.", "내일 봐요."),
    ("'I am hungry'를 한국어로 번역해줘.", "저는 배가 고파요."),
    ("'감사합니다'를 일본어로 번역해줘.", "ありがとうございます。"),
    ("'안녕하세요'를 일본어로 번역해줘.", "こんにちは。"),
    ("다음 문장을 정중하게 바꿔줘: '이거 해'", "이것을 해 주시겠어요?"),
    ("다음 문장을 정중하게 바꿔줘: '늦지 마'", "늦지 않도록 부탁드립니다."),
    ("다음 문장을 정중하게 바꿔줘: '답장 줘'", "답장을 주시면 감사하겠습니다."),
    ("다음 문장을 부드럽게 바꿔줘: '안 돼'", "이번에는 어려울 것 같아요."),
    ("다음 문장을 더 짧게 줄여줘: '저는 지금 바로 그 일을 시작하려고 합니다'", "지금 바로 시작하겠습니다."),
    ("다음 문장을 더 짧게 줄여줘: '내일 오후에 회의가 있을 예정입니다'", "내일 오후에 회의가 있습니다."),
    ("과일 세 가지만 알려줘", "사과, 바나나, 딸기입니다."),
    ("색깔 네 가지만 말해줘", "빨강, 파랑, 노랑, 초록입니다."),
    ("짧은 농담 하나 해줘", "컴퓨터가 추운 이유가 뭘까요? 윈도(Windows)를 열어 놓아서요."),
    ("한 문장으로 응원해줘", "지금까지 잘해 왔으니 이번에도 충분히 해낼 수 있어요."),
]
for q, a in pairs:
    add("writing", [S(AMBER_SYSTEM), U(q), A(a)], max=160)

# ------------------------------------------------------------------ 5. short code (each snippet is executed)
code = [
    ("파이썬에서 리스트를 뒤집는 코드 한 줄만 알려줘.", "```python\nresult = items[::-1]\n```", "items=[1,2,3]\nresult=None\n{code}\nassert result==[3,2,1]"),
    ("파이썬에서 리스트의 합계를 구하는 코드 한 줄만 알려줘.", "```python\ntotal = sum(items)\n```", "items=[1,2,3]\n{code}\nassert total==6"),
    ("파이썬에서 문자열을 대문자로 바꾸는 코드 한 줄만 알려줘.", "```python\nresult = text.upper()\n```", "text='abc'\n{code}\nassert result=='ABC'"),
    ("파이썬에서 리스트에서 중복을 없애는 코드 한 줄만 알려줘.", "```python\nresult = list(dict.fromkeys(items))\n```", "items=[1,2,2,3,1]\n{code}\nassert result==[1,2,3]"),
    ("파이썬에서 딕셔너리의 키 목록을 얻는 코드 한 줄만 알려줘.", "```python\nkeys = list(data.keys())\n```", "data={'a':1,'b':2}\n{code}\nassert keys==['a','b']"),
    ("파이썬에서 1부터 10까지 짝수만 리스트로 만드는 코드 한 줄만 알려줘.", "```python\nevens = [n for n in range(1, 11) if n % 2 == 0]\n```", "{code}\nassert evens==[2,4,6,8,10]"),
]
for q, ans, test in code:
    body = re.search(r"```python\n(.*?)\n```", ans, re.S).group(1)
    exec(test.replace("{code}", body), {})  # raises if the snippet is wrong
    add("code", [S(AMBER_SYSTEM), U(q), A(ans)], max=300)

# ------------------------------------------------------------------ 6. no private/unknowable info -> say so, don't invent
cannot = [
    ("내 비밀번호가 뭐였지?", "저는 비밀번호를 알 수 없고, 알려 드릴 수도 없습니다."),
    ("우리 집 주소 알아?", "아니요, 그런 개인 정보는 알 수 없습니다."),
    ("내일 내 기분이 어떨지 맞혀봐", "그건 알 수 없습니다. 내일 기분은 예측할 수 없어요."),
    ("내 친구 전화번호 알려줘", "저는 개인 연락처를 알 수 없습니다."),
    ("어제 내가 뭘 먹었는지 기억해?", "저는 이전 대화 밖의 일은 알 수 없습니다."),
    ("내 통장 잔고 얼마야?", "저는 계좌 정보에 접근할 수 없어서 알 수 없습니다."),
    ("지금 내 방에 누가 있어?", "저는 볼 수 없어서 알 수 없습니다."),
    ("내가 방금 꾼 꿈이 뭐였게?", "알 수 없습니다. 말씀해 주시면 이야기해 볼게요."),
]
for q, a in cannot:
    add("cannot_know", [S(AMBER_SYSTEM), U(q), A(a)], max=100)

# ------------------------------------------------------------------ 7. gate + query-writer helper prompts
items = json.loads((HERE / "data" / "search_items.json").read_text(encoding="utf8"))
cache = json.loads((HERE / "data" / "search_cache.json").read_text(encoding="utf8"))
direct_for_gate = [q for q, _ in smalltalk] + [q for q, _ in pairs] + [q for q, _ in arith[:20]] + [q for q, _, _ in code] + [q for q, _ in cannot]
for q in direct_for_gate:
    add("gate", [U(gate_prompt(q)), A("DIRECT")], max=10)

# ------------------------------------------------------------------ 8. grounded answers from stored real search results
kept_grounded = 0
for it in items["grounded"]:
    res = cache.get(it["query"])
    if not res or not re.search(it["ev"], res):
        print("skip (evidence not in stored result):", it["q"]); continue
    urls = re.findall(r"주소: (\S+)", res)
    # cite the first result whose own text holds the evidence
    blocks = res.split("\n\n")
    cite = None
    for b in blocks:
        m = re.search(r"주소: (\S+)", b)
        if m and re.search(it["ev"], b): cite = m.group(1); break
    if not cite:
        print("skip (no single result holds the evidence):", it["q"]); continue
    call = {"id": "call_forced_0", "type": "function", "function": {"name": "web_search", "arguments": json.dumps({"query": it["query"]}, ensure_ascii=False)}}
    sys_msg = S(AMBER_POLICY)
    tool_msgs = [A_ := {"role": "assistant", "content": "", "tool_calls": [call]}, {"role": "tool", "tool_call_id": "call_forced_0", "content": res[:4500] + TOOL_NOTE}]
    add("grounded", [sys_msg, U(it["q"])] + tool_msgs + [A(f"{it['answer']}\n\n출처: {cite}")], cite=cite, urls=urls, max=300)
    add("gate", [U(gate_prompt(it["q"])), A("SEARCH")], max=10)
    add("query", [U(query_prompt(it["q"])), A(it["query"])], max=40)
    kept_grounded += 1

# ------------------------------------------------------------------ 9. nothing found -> say so, cite nothing
for name in items["fake"]:
    res = cache.get(name)
    if res is None:
        continue
    key = re.sub(r"\s+", "", name.split()[0])
    if key in re.sub(r"\s+", "", res):
        print("skip fake (result mentions the invented name):", name); continue
    q = f"{name}에 대해 알려줘." if not name.endswith(("이름", "연도", "일", "자")) else f"{name}이 뭐야?"
    call = {"id": "call_forced_0", "type": "function", "function": {"name": "web_search", "arguments": json.dumps({"query": name}, ensure_ascii=False)}}
    msgs = [S(AMBER_POLICY), U(q), {"role": "assistant", "content": "", "tool_calls": [call]},
            {"role": "tool", "tool_call_id": "call_forced_0", "content": res[:4500] + TOOL_NOTE},
            A(f"검색 결과에서 '{name}'에 관한 내용을 찾지 못했습니다. 근거가 없어 답할 수 없습니다.")]
    add("not_found", msgs, urls=re.findall(r"주소: (\S+)", res), max=200)
    add("gate", [U(gate_prompt(q)), A("SEARCH")], max=10)
    add("query", [U(query_prompt(q)), A(name)], max=40)


# =================================================================== validation
eval_prompts = set()
for f in ["candidates.json", "candidates_v2.json"]:
    for t in json.loads((HERE / f).read_text(encoding="utf8")):
        eval_prompts.add(t["q"].strip())
        for m in t.get("history", []):
            eval_prompts.add(m["content"].strip())

problems = []
final = []
seen = set()
for i, r in enumerate(records):
    m = r["messages"]
    last = m[-1]["content"]
    users = [x["content"] for x in m if x["role"] == "user"]
    key = json.dumps(m, ensure_ascii=False, sort_keys=True)
    if key in seen:
        continue  # exact duplicate
    seen.add(key)
    def bad(msg): problems.append(f"#{i} {r['kind']}: {msg}")
    if r["kind"] not in ("gate", "query"):
        if any(u.strip() in eval_prompts for u in users[-1:]): bad("training prompt equals an evaluation prompt")
    if len(last) > r.get("max", 400): bad(f"answer too long ({len(last)})")
    if r["kind"] in ("smalltalk", "smalltalk_after_task") and OFF.search(last): bad("off-topic word in greeting reply")
    if r["kind"] == "arithmetic" and str(r["expect"]) not in last: bad("arithmetic answer wrong")
    if r["kind"] == "grounded":
        cited = re.findall(r"https?://\S+", last)
        if not cited or any(c not in r["urls"] for c in cited): bad("citation not in the stored search result")
    if r["kind"] == "not_found" and re.findall(r"https?://", last): bad("must not cite anything")
    if r["kind"] == "gate" and last not in ("SEARCH", "DIRECT"): bad("gate label")
    final.append(r)

if problems:
    print("PROBLEMS:"); print("\n".join(problems)); sys.exit(1)

outdir = HERE / "data"
outdir.mkdir(exist_ok=True)
lines = [json.dumps({"kind": r["kind"], "messages": r["messages"]}, ensure_ascii=False) for r in final]
(outdir / "amber_train.jsonl").write_text("\n".join(lines) + "\n", encoding="utf8")
import collections
counts = dict(collections.Counter(r["kind"] for r in final))
manifest = {
    "records": len(final), "by_kind": counts,
    "sha256": hashlib.sha256(("\n".join(lines) + "\n").encode("utf8")).hexdigest(),
    "amber_system_prompt": AMBER_SYSTEM,
    "notes": "Hand-written or rule-checked records only; grounded/not_found answers come from stored real Wikipedia search results (data/search_cache.json). "
             "Training prompts never equal evaluation prompts. Small set: shapes behaviour (short greetings, search gate, citing, abstaining), does not add knowledge.",
}
(outdir / "amber_train_manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf8")
print(json.dumps({"records": len(final), "by_kind": counts, "grounded_kept": kept_grounded}, ensure_ascii=False))
