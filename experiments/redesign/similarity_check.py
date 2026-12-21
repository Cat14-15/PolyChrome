"""Overlap check between candidate training tasks and Cyan-Eval v1 (token 5-gram Jaccard-style containment + name/idea collisions).
Usage: python similarity_check.py new_tasks.jsonl [--max 0.30]
Writes <input>.sim.json with per-task max containment vs any eval task and a keep/drop decision."""
import json, re, sys, pathlib
H = pathlib.Path(__file__).resolve().parent
TOK = re.compile(r'[A-Za-z_][A-Za-z0-9_]*|\d+|[^\sA-Za-z0-9_]')


def grams(text, n=5):
    t = TOK.findall(text)
    return {tuple(t[i:i + n]) for i in range(max(0, len(t) - n + 1))}


def task_text(t):
    return '\n'.join(t['files'].values()) + '\n' + t.get('tests', '')


def idents(t):
    return set(re.findall(r'\b(?:class|struct|enum)\s+([A-Za-z_]\w*)', '\n'.join(t['files'].values())))


def main():
    path = sys.argv[1]
    mx = float(sys.argv[sys.argv.index('--max') + 1]) if '--max' in sys.argv else 0.30
    ev = [json.loads(l) for l in open(H / 'cyan_eval_v1.jsonl', encoding='utf8')]
    ev_g = [(e['id'], grams(task_text(e)), idents(e)) for e in ev]
    ev_names = set().union(*[x[2] for x in ev_g])
    rows = [json.loads(l) for l in open(path, encoding='utf8')]
    out = {}
    seen_g = []
    for r in rows:
        g = grams(task_text(r))
        best = (0.0, None)
        for i, eg, _ in ev_g:
            if not g:
                continue
            c = len(g & eg) / len(g)
            if c > best[0]:
                best = (c, i)
        dup = 0.0
        for og in seen_g:
            if g:
                dup = max(dup, len(g & og) / len(g))
        name_hit = sorted(idents(r) & ev_names)
        drop = best[0] > mx or dup > 0.5 or bool(name_hit)
        out[r['id']] = {'max_containment_vs_eval': round(best[0], 3), 'closest_eval': best[1], 'dup_vs_earlier_new': round(dup, 3),
                        'class_name_collisions': name_hit, 'drop': drop}
        seen_g.append(g)
    pathlib.Path(path + '.sim.json').write_text(json.dumps(out, indent=1), encoding='utf8')
    print('tasks', len(rows), 'drop', sum(v['drop'] for v in out.values()), 'max containment', max(v['max_containment_vs_eval'] for v in out.values()))


if __name__ == '__main__':
    main()
