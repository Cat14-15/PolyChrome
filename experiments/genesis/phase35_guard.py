"""Post-holdout capability check. Never silently drop an unsupported condition."""
import re
from tempfile import TemporaryDirectory
from pathlib import Path
from phase35 import systems,holdout,save,HERE,editor,fixtures
from phase26 import norm
from phase23 import clauses

# A recognizable conditional must explicitly name an observable event.
# Unknown text inside the condition is not a capability.
EN = re.compile(r'\b(?:only if|if|provided that|as long as|in case|whenever|unless|when)\b')
SUBJECT = r'(?:(?:the )?ball |it )?'
PREDICATE = re.compile(r'(?:'+SUBJECT+r'(?:hits|touches|misses|does not hit|does not touch)(?: the wall)?|there is (?:no |a )?(?:collision|contact))')
ACTION = re.compile(r'\b(?:shake|slow|add|reduce|apply|please)\b')
KO = re.compile(r'(?:공이\s*)?(?:벽에\s*)?(?:충돌하면|닿으면|닿지 않으면|충돌하지 않으면|빗나가면|충돌이 없으면)')
MARKER = re.compile(r'면(?:서)?|경우|때만|조건|한해서|에만')


def supported(text):
    for part in clauses(text):
        s=norm(part)
        marks=list(EN.finditer(s))
        if len(marks)>1:
            return False
        if marks:
            m=marks[0]
            if m.group()=='unless':
                return False
            condition=s[m.end():].strip()
            if m.start()==0:
                action=ACTION.search(condition)
                if not action:
                    return False
                condition=condition[:action.start()].strip()
            if not PREDICATE.fullmatch(condition):
                return False
        # Remove the object noun before scanning for conditional endings.
        ko=s.replace('화면','')
        if MARKER.search(ko):
            match=KO.match(ko)
            if not match or MARKER.search(ko[match.end():]):
                return False
    return True


def execute(state,text,src,target):
    if not supported(text):
        return dict(status='unsupported_condition')
    return state.execute(text,src,target)


def main():
    state=systems()['hybrid']
    results=[]
    with TemporaryDirectory() as tmp:
        for i,(_,_,text) in enumerate(holdout()):
            if not supported(text):
                results.append(i)
        # Repeat the original failure and new variants with a valid first clause.
        cases=[holdout()[19][2],
            'Slow down time before impact;shake the screen only if the player smiles',
            'Shake the screen at impact;slow down time if the wall is moving',
            'Shake the screen at impact;slow down time provided that it is raining',
            '충돌 직전에 시간을 느리게 해;비가 오면 화면을 흔들어',
            '충돌 순간 화면을 흔들어;조명이 어두울 때만 시간을 느리게 해',
            '충돌 순간 화면을 흔들어;벽에 닿으면 날씨가 좋을 경우 시간을 느리게 해']
        src=HERE/'verified12/after.mp4'
        for i,t in enumerate(cases):
            target=Path(tmp)/f'blocked-{i}.mp4'
            row=execute(state,t,src,target)
            assert row['status']=='unsupported_condition' and not target.exists(),i
        assert not state.counts
        checks=['if the ball misses shake the view','shake the screen if the ball hits the wall',
                'when the ball does not hit the wall shake the camera','공이 빗나가면 화면을 흔들어',
                '벽에 닿지 않으면 카메라를 흔들어']
        assert all(map(supported,checks))
        target=Path(tmp)/'control.mp4'
        row=execute(state,holdout()[0][2],HERE/'verified35/source.mp4',target)
        assert row['status']=='verified' and target.exists()
        assert editor.vision.read(target).tobytes()==editor.vision.read(HERE/'verified35/edited.mp4').tobytes()
        replay=[]
        state=systems()['hybrid']
        for i,(source,text,expected) in enumerate(fixtures(Path(tmp),cases=holdout(),seed=3501)):
            dest=Path(tmp)/f'replay-{i}.mp4'
            actual=execute(state,text,source,dest)
            assert dest.exists()==(actual['status']=='verified')
            if dest.exists():
                assert expected and actual['ops']==expected
            replay.append(actual['status'])
    report=dict(newly_rejected=results,blocked=len(cases),supported_phrases=len(checks),replayed_control=row,
                replay=replay,completed=replay[:12].count('verified'),wrong_writes=replay[12:].count('verified'))
    print(report)
    save('35-guard',report)


if __name__=='__main__':
    main()
