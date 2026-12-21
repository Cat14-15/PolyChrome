"""Parse authored .task files -> validated Cyan-Eval JSONL.

Task file syntax (many tasks per file):
@@ ID <id>          @@ TIER T1|T2|T3     @@ LANG en|ko     @@ KIND fix|implement|repair
@@ REQUEST          (multi-line request text)
@@ FILE <name.cs>   (source; may contain <<<< buggy ==== fixed >>>> blocks)
@@ TEST             (hidden tests, class HiddenTests { public static IEnumerable<string> Run() })
Validation: reference passes (compile+tests+api), start fails (kind repair: fails to compile; else compiles but tests fail),
start differs from reference.
"""
import sys, re, json, hashlib, pathlib, concurrent.futures
H = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(H))
from judge import judge

def expand(src, side):
    out, mode = [], 'both'
    for line in src.split('\n'):
        s = line.strip()
        if s == '<<<<': mode = 'bug'; continue
        if s == '====': mode = 'fix'; continue
        if s == '>>>>': mode = 'both'; continue
        if mode == 'both' or mode == side: out.append(line)
    return '\n'.join(out)

def parse(path):
    tasks, cur, sect = [], None, None
    for line in pathlib.Path(path).read_text(encoding='utf8').split('\n'):
        m = re.match(r'@@ (\w+)\s*(.*)$', line)
        if m:
            k, v = m.group(1), m.group(2).strip()
            if k == 'ID':
                cur = {'id': v, 'files': {}, 'request': '', 'test': '', 'tier': 'T1', 'lang': 'en', 'kind': 'fix', 'src': str(pathlib.Path(path).name)}
                tasks.append(cur); sect = None
            elif k in ('TIER', 'LANG', 'KIND'): cur[k.lower()] = v
            elif k == 'REQUEST': sect = ('request',)
            elif k == 'FILE': sect = ('file', v); cur['files'][v] = ''
            elif k == 'TEST': sect = ('test',)
            continue
        if cur is None or sect is None: continue
        if sect[0] == 'request': cur['request'] += line + '\n'
        elif sect[0] == 'test': cur['test'] += line + '\n'
        else: cur['files'][sect[1]] += line + '\n'
    for t in tasks:
        t['request'] = t['request'].strip()
    return tasks

def validate(t):
    start = {n: expand(s, 'bug') for n, s in t['files'].items()}
    ref = {n: expand(s, 'fix') for n, s in t['files'].items()}
    prob = []
    if start == ref: prob.append('start==reference')
    r = judge(ref, t['test'], start=start)
    if not r.get('compile_ok'): prob.append('reference compile fail: ' + str(r.get('diagnostics'))[:300])
    elif not r.get('api_ok', True): prob.append('reference api change')
    elif not r.get('tests_pass'): prob.append('reference tests fail: ' + str(r.get('failures'))[:300])
    s = judge(start, t['test'])
    if t['kind'] == 'repair':
        if s.get('compile_ok'): prob.append('repair task: start compiles')
    else:
        if not s.get('compile_ok'): prob.append('start does not compile: ' + str(s.get('diagnostics'))[:200])
        elif s.get('tests_pass'): prob.append('start passes tests (no-op passes)')
    return start, ref, s, prob

def main(files, out):
    tasks = []
    for f in files: tasks += parse(f)
    ids = [t['id'] for t in tasks]
    assert len(ids) == len(set(ids)), 'duplicate ids'
    rows, bad = [], []
    with concurrent.futures.ThreadPoolExecutor(6) as ex:
        results = list(ex.map(validate, tasks))
    for t, (start, ref, s, prob) in zip(tasks, results):
        if prob: bad.append((t['id'], prob)); continue
        diag = s.get('diagnostics') if t['kind'] == 'repair' else None
        rows.append({'id': t['id'], 'tier': t['tier'], 'lang': t['lang'], 'kind': t['kind'], 'request': t['request'],
                     'files': start, 'reference': ref, 'tests': t['test'], 'compiler_diagnostic': diag, 'source': t['src']})
    pathlib.Path(out).write_text('\n'.join(json.dumps(r, ensure_ascii=False) for r in rows) + '\n', encoding='utf8')
    sha = hashlib.sha256(pathlib.Path(out).read_bytes()).hexdigest()
    from collections import Counter
    print('accepted', len(rows), 'rejected', len(bad), 'sha256', sha)
    print('tiers', Counter(r['tier'] for r in rows), 'lang', Counter(r['lang'] for r in rows), 'kind', Counter(r['kind'] for r in rows))
    for i, p in bad: print('REJECT', i, p)

if __name__ == '__main__':
    main(sys.argv[2:], sys.argv[1])
