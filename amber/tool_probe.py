"""Probe: does llama-server + Qwen3.5 return structured tool_calls for web_search / read_page?"""
import json, sys, time, urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:18995"
TOOLS = [
    {"type": "function", "function": {"name": "web_search", "description": "인터넷(위키백과)에서 최신 정보나 사실을 검색한다. 모르거나 최신 정보가 필요하면 사용한다.",
        "parameters": {"type": "object", "properties": {"query": {"type": "string", "description": "검색어"}}, "required": ["query"]}}},
    {"type": "function", "function": {"name": "read_page", "description": "웹 페이지 주소를 열어 본문을 읽는다.",
        "parameters": {"type": "object", "properties": {"url": {"type": "string"}}, "required": ["url"]}}},
]
SYSTEM = "당신은 Polychrome Amber입니다. 사실 확인이 필요하면 도구를 쓰고, 도구 결과에 있는 내용만으로 출처와 함께 한국어로 답하세요. 간단한 대화나 상식은 도구 없이 바로 답하세요."


def ask(messages, tools=True):
    body = {"messages": messages, "max_tokens": 400, "temperature": 0, "chat_template_kwargs": {"enable_thinking": False}}
    if tools: body["tools"] = TOOLS
    r = urllib.request.Request(BASE + "/v1/chat/completions", json.dumps(body).encode("utf8"), {"Content-Type": "application/json"})
    t = time.time()
    j = json.load(urllib.request.urlopen(r, timeout=180))
    return j["choices"][0], round(time.time() - t, 1)


for q in ["유니티 게임 엔진은 언제 처음 공개됐어?", "안녕! 오늘 기분 어때?", "1+1은 얼마야?"]:
    ch, sec = ask([{"role": "system", "content": SYSTEM}, {"role": "user", "content": q}])
    m = ch["message"]
    print(q, "->", ch["finish_reason"], sec, "s | tool_calls:", json.dumps(m.get("tool_calls"), ensure_ascii=False), "| content:", repr((m.get("content") or "")[:120]))
