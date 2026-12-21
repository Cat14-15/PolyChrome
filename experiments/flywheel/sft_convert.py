"""verified.jsonl + convos.jsonl -> SFT 학습 파일(채팅 형식, 도구 호출 포함).

도구 호출은 이 에이전트 루프에서 assistant 가 내보내는 JSON 행동({"tool":...}, SEARCH/REPLACE 블록, {"final":...})이므로
메시지는 그대로 role=user/assistant 텍스트다(템플릿 tool_calls 필드가 아니라 루프가 실제로 쓰는 프로토콜 그대로 학습해야 한다).

통과 판정(check_scenario)을 통과한 시도(verified.jsonl 의 scenario+ver+seed)에 해당하는 대화만 쓴다. 두 가지 출력:
  --mode turns  : assistant 턴 하나당 레코드 하나(앞의 모든 메시지 + 그 턴). 학습은 마지막 assistant 메시지에만 손실을 준다(amber/train_amber.py 와 같은 규약).
  --mode full   : 대화 하나당 레코드 하나(참고용 덤프. Qwen 템플릿이 앞선 assistant 턴의 think 블록을 다르게 렌더링해서 학습에는 turns 를 쓴다).
나쁜 턴(형식 오류/이미 실패한 호출/허용 안 됨/없는 도구/적용 실패/컴파일 거부)은 기본으로 학습에서 뺀다(--keep-bad 로 유지).
사용: python sft_convert.py [--mode turns|full] [--out sft/agent_sft.jsonl] [--min-steps 1]
"""
import argparse, collections, json, os, re

H = os.path.dirname(os.path.abspath(__file__))
BAD_OBS = re.compile(r'^RESULT:\n(Format error|Unknown tool|That exact call already failed|You already called|Not allowed|Edit failed|Tool error|Unity apply failed|The edit was REJECTED)', re.S)


def load(path):
    if not os.path.exists(path): return []
    return [json.loads(l) for l in open(path, encoding='utf8') if l.strip()]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--mode', default='turns'); ap.add_argument('--out', default=os.path.join(H, 'sft', 'agent_sft.jsonl'))
    ap.add_argument('--keep-bad', action='store_true'); ap.add_argument('--convos', default=os.path.join(H, 'convos.jsonl')); ap.add_argument('--verified', default=os.path.join(H, 'verified.jsonl'))
    a = ap.parse_args()
    ok = {(v['scenario'], v.get('ver'), v.get('seed')) for v in load(a.verified)}
    convos = load(a.convos)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    stats = collections.Counter(); rows = []
    for c in convos:
        key = (c['scenario'], c.get('ver'), c.get('seed'))
        stats['convos'] += 1
        if key not in ok: stats['skipped_not_verified'] += 1; continue
        msgs = c['msgs']; stats['verified_convos'] += 1
        # 나쁜 턴 표시: assistant 턴 i 의 결과(관찰)가 msgs[i+1]
        keep = []
        for i, m in enumerate(msgs):
            if m['role'] != 'assistant': continue
            nxt = msgs[i + 1]['content'] if i + 1 < len(msgs) and msgs[i + 1]['role'] == 'user' else ''
            bad = bool(BAD_OBS.match(nxt))
            keep.append((i, bad))
        if a.mode == 'turns':
            for i, bad in keep:
                if bad and not a.keep_bad: stats['dropped_bad_turns'] += 1; continue
                # 앞쪽의 나쁜 턴도 맥락에서는 그대로 둔다(실제로 모델이 본 대화이므로)
                rows.append({'kind': 'agent_turn', 'scenario': c['scenario'], 'ver': c.get('ver'), 'loopHash': c.get('loopHash'), 'turn': i // 2, 'messages': msgs[:i + 1]}); stats['records'] += 1
        else:
            train = [i for i, bad in keep if a.keep_bad or not bad]
            rows.append({'kind': 'agent_full', 'scenario': c['scenario'], 'ver': c.get('ver'), 'loopHash': c.get('loopHash'), 'messages': msgs, 'train_turns': train}); stats['records'] += 1
    with open(a.out, 'w', encoding='utf8') as f:
        for r in rows: f.write(json.dumps(r, ensure_ascii=False) + '\n')
    print(json.dumps(dict(stats), ensure_ascii=False), '->', a.out)


if __name__ == '__main__':
    main()
