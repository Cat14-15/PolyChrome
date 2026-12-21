"""Regression-only replay using the selected tree agreement route."""
from phase40 import Independent,editor,fixtures,Path,TemporaryDirectory,HERE,save,FILE,PROGRAM,WEIGHTS
from phase35 import holdout
from phase35_guard import execute


def main():
    state=Independent(editor.vision.load(),True)
    paths=[HERE/'phase36-results.json',FILE,PROGRAM,WEIGHTS]
    rows=[]
    with TemporaryDirectory() as tmp:
        for i,(source,text,ops) in enumerate(fixtures(Path(tmp),cases=holdout(),seed=3501)):
            target=Path(tmp)/f'{i}.mp4'
            result=execute(state,text,source,target)
            got=result.get('ops',[])
            assert bool(got)==target.exists()
            rows.append(dict(case=i,status=result['status'],expected=ops,actual=got))
    report=dict(language_bytes=sum(f.stat().st_size for f in paths),
        completed=sum(bool(r['expected']) and r['actual']==r['expected'] for r in rows),
        wrong=[r['case'] for r in rows if r['actual'] and r['expected']!=r['actual']],
        blocked=sum(not r['expected'] and not r['actual'] for r in rows))
    print(report,flush=True)
    save('40-replay',dict(report,rows=rows))


if __name__=='__main__':
    main()
