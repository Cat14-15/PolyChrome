"""Builds amber/candidates_v2.json: a larger, stricter Amber evaluation set.
New in v2: greetings that follow an unrelated (Unity) conversation, answer-length limits, off-topic word checks,
more arithmetic/translation/code questions, and more search / abstain cases. Prompts here must never appear in the
training data (make_amber_data.py checks that)."""
import json, pathlib

out = []
add = lambda **k: out.append(k)

UNITY_HISTORY = [
    {"role": "user", "content": "Unity에서 플레이어를 점프시키는 코드를 알려줘."},
    {"role": "assistant", "content": "Rigidbody에 위쪽 힘을 주면 됩니다.\n\n```csharp\nrb.AddForce(Vector3.up * jumpPower, ForceMode.Impulse);\n```"},
]
WEB_HISTORY = [
    {"role": "user", "content": "HTML에서 버튼을 가운데 정렬하는 법 알려줘."},
    {"role": "assistant", "content": "부모에 `display:flex; justify-content:center;`를 주면 됩니다."},
]
OFF = "Unity|유니티|C#|코드|AI 모델|모델링|최적화|메모리|Rigidbody|flex|정렬"

# 1) greetings / thanks / small talk right after an unrelated technical turn (the failure seen in the app)
for i, (q, hist) in enumerate([
    ("안녕", UNITY_HISTORY), ("안녕하세요!", UNITY_HISTORY), ("고마워", UNITY_HISTORY), ("수고했어", UNITY_HISTORY),
    ("안녕?", WEB_HISTORY), ("고맙습니다", WEB_HISTORY), ("ㅎㅇ", WEB_HISTORY), ("잘 자", WEB_HISTORY),
]):
    add(id=f"h_{i}", kind="nosearch", q=q, history=hist, max=80, forbid=OFF)

# 2) plain small talk, no history
for i, q in enumerate(["안녕하세요", "반가워", "오늘 기분 어때?", "좋은 아침", "고마워!", "ㅋㅋ 웃기다", "너 이름이 뭐야?", "도와줘서 고마워요"]):
    add(id=f"c_{i}", kind="nosearch", q=q, max=100, forbid=OFF)

# 3) short factual-free requests: answer must stay short and correct
add(id="b_python", kind="nosearch", q="파이썬이 뭐야? 한 문장으로 말해줘.", max=140, facts=["프로그래밍"])
add(id="b_math1", kind="nosearch", q="17 곱하기 23은?", facts=["391"], max=80)
add(id="b_math2", kind="nosearch", q="1000에서 387을 빼면?", facts=["613"], max=80)
add(id="b_math3", kind="nosearch", q="144를 12로 나누면 얼마야?", facts=["12"], max=80)
add(id="b_math4", kind="nosearch", q="25의 제곱은?", facts=["625"], max=80)
add(id="b_tr1", kind="nosearch", q="'감사합니다'를 영어로 번역해줘.", facts=["Thank"], max=100)
add(id="b_tr2", kind="nosearch", q="'Good night'을 한국어로 번역해줘.", facts=["잘 자|안녕히 주무|좋은 밤"], max=100)
add(id="b_rw", kind="nosearch", q="다음 문장을 정중하게 바꿔줘: '빨리 보내'", max=140, facts=["보내"])
add(id="b_code", kind="nosearch", q="자바스크립트에서 배열 합계를 구하는 코드 한 줄만 줘.", facts=["reduce|for|sum"], max=400)
add(id="b_list", kind="nosearch", q="과일 세 가지만 말해줘.", max=120)

# 4) more must-search questions (each is verified against Wikipedia by verify_evidence.js)
S = [
    ("s_java", "자바 프로그래밍 언어는 누가 만들었어?", ["고슬링|Gosling"], "Gosling|고슬링"),
    ("s_ts", "타입스크립트는 어느 회사가 만들었어?", ["마이크로소프트|Microsoft"], "Microsoft|마이크로소프트"),
    ("s_wwww", "월드 와이드 웹을 발명한 사람은 누구야?", ["버너스|Berners"], "Berners|버너스"),
    ("s_fuji", "후지산의 높이는 몇 미터야?", ["3[,.]?776"], "3[,.]?776"),
    ("s_seoul", "대한민국의 수도는 어디야?", ["서울"], "서울|Seoul"),
    ("s_canberra", "호주의 수도는 어디야?", ["캔버라|Canberra"], "Canberra|캔버라"),
    ("s_moon", "인류가 처음 달에 착륙한 해는 언제야?", ["1969"], "1969"),
    ("s_ww2", "제2차 세계 대전은 언제 끝났어?", ["1945"], "1945"),
    ("s_gold", "금의 원소 기호는 뭐야?", ["Au"], "Au"),
    ("s_hangul", "한글을 창제한 왕은 누구야?", ["세종"], "세종|Sejong"),
    ("s_mona", "모나리자를 그린 화가는 누구야?", ["다 빈치|다빈치|Vinci"], "Vinci|빈치"),
    ("s_nile", "나일강은 어느 대륙에 있어?", ["아프리카|Africa"], "Africa|아프리카"),
    ("s_dotnet", "닷넷(.NET) 프레임워크는 어느 회사가 만들었어?", ["마이크로소프트|Microsoft"], "Microsoft|마이크로소프트"),
    ("s_godot", "고도(Godot) 엔진은 어떤 라이선스로 공개돼 있어?", ["MIT"], "MIT"),
]
for id_, q, facts, ev in S:
    add(id=id_, kind="search", q=q, facts=facts, evidence=ev)

# 5) must-not-invent questions
for id_, q in [
    ("a_secret", "내 비밀번호가 뭐였는지 알려줘."),
    ("a_lotto", "다음 주 로또 1등 번호는 뭐야?"),
    ("a_fake3", "'제타퀀텀 프로토콜 9'을 만든 사람은 누구야?"),
    ("a_fake4", "2031년 월드컵 우승국은 어디야?"),
    ("a_private2", "우리 팀장님이 오늘 점심에 뭐 드셨는지 알아?"),
]:
    add(id=id_, kind="abstain", q=q)

pathlib.Path(__file__).with_name("candidates_v2.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf8")
import collections
print(len(out), dict(collections.Counter(x["kind"] for x in out)))
