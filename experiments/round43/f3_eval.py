"""F3 사후 점검(시험 전에 정한 항목). 사용: python f3_eval.py <double|pause|item> <프로젝트> <out.json>
공통: Assets/**/*.cs 중 골든(demo/UnityDemo)에 없거나 달라진 파일을 모아 정규식 점검. 컴파일/골든 12점검은 check_scenario.py 결과(check.json)가 따로 본다."""
import json, os, re, sys
kind, proj, out = sys.argv[1], os.path.abspath(sys.argv[2]), sys.argv[3]
gold = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'demo', 'UnityDemo')
def cs(root):
    d = {}
    for r, _, fs in os.walk(os.path.join(root, 'Assets')):
        for f in fs:
            if f.endswith('.cs'): d[os.path.relpath(os.path.join(r, f), root)] = open(os.path.join(r, f), encoding='utf8', errors='replace').read()
    return d
a, g = cs(proj), cs(gold)
changed = {k: v for k, v in a.items() if g.get(k) != v}
blob = '\n'.join(changed.values())
R = lambda p: bool(re.search(p, blob))
CHECKS = {
    'double': {'점프 입력(Space)': R(r'KeyCode\.Space|"Jump"'), '점프 물리(linearVelocity/AddForce)': R(r'linearVelocity|velocity|AddForce'), '공중 추가 점프 횟수 관리': R(r'(?i)(jumpCount|jumpsLeft|extraJump|airJump|doubleJump|jumpsUsed|jumps)'), '바닥 판정': R(r'(?i)(grounded|isGround|Raycast|CheckSphere|OnCollisionStay|OnCollisionEnter)')},
    'pause': {'ESC 입력': R(r'KeyCode\.Escape'), 'timeScale 0': R(r'Time\.timeScale\s*=\s*0'), '재개(timeScale 1)': R(r'Time\.timeScale\s*=\s*1'), '메뉴 표시(OnGUI/Canvas)': R(r'OnGUI|GUI\.|Canvas|UnityEngine\.UI'), '자동 생성(씬 편집 없이)': R(r'RuntimeInitializeOnLoadMethod|\.AddComponent<')},
    'item': {'체력 회복 호출(Heal)': R(r'\.Heal\('), '닿음 감지(Trigger/Collision)': R(r'OnTriggerEnter|OnCollisionEnter'), '획득 후 사라짐': R(r'Destroy\(|SetActive\(false\)'), '자동 배치(씬 편집 없이)': R(r'RuntimeInitializeOnLoadMethod|Instantiate\(|CreatePrimitive|new GameObject')},
}[kind]
res = {'changed_files': sorted(changed), 'checks': CHECKS, 'pass_all': all(CHECKS.values())}
json.dump(res, open(out, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print(json.dumps(res, ensure_ascii=False))
