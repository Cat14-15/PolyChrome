"""Genesis 22: require semantic evidence for a single bounded video edit."""
import json
import re
import unicodedata
import numpy as np
from tempfile import TemporaryDirectory
from pathlib import Path
import phase18 as lang
import phase19 as vision
import phase20 as editor
from phase21 import CASES

HERE = Path(__file__).resolve().parent
# Consume the longest condition first so that "no collision" is never a prohibition.
RULES = [
 ('miss',r'충돌(?:이)?\s*없을|충돌하지\s*않으면|(?:벽에\s*)?닿지\s*않으면|빗나가면|\b(?:no (?:collision|contact)|miss(?:es|ed)?)\b'),
 ('event',r'충돌(?:하는|하기|한|할)?|부딪히기|부딪힌|닿(?:기|는|은|을)|\b(?:impact|collision|contact|hits?|touches|collides?)\b'),
 ('before',r'직전(?:에는|에)?|전(?:에는|에)|\b(?:before|prior to)\b'),
 ('after',r'직후(?:에는|에)?|이후(?:에는|에)?|\bafter\b'),
 ('at',r'순간(?:에)?|때(?:에는|에)?|\b(?:when|at|upon)\b'),
 ('shake',r'흔들어(?:주세요|줘|라)?|\bshake\b'),
 ('slow',r'느리게\s*해(?:줘)?|(?:재생\s*)?속도를\s*(?:낮춰|줄여)|\bslow down\b'),
 ('object',r'화면을|카메라를|시간을|\b(?:screen|camera|time|playback)\b'),
 ('context',r'벽에|공이|주세요|줘|\b(?:the|a|an|ball|wall|if|there is|just|right|please|on|immediately)\b')]
LEX = re.compile('|'.join('(?P<'+k+'>'+p+')' for k,p in RULES))
BAN = re.compile(r'지\s*(?:마|말|않)|금지|하지마|안\s*돼|말고|빼고|\b(?:not|never|avoid|without|nothing|skip|stop|don.t|no)\b')


def evidence(text):
    s = unicodedata.normalize('NFKC',text).casefold().strip()
    s = ' '.join(s.split())
    matches = list(LEX.finditer(s))
    unparsed = LEX.sub(' ',s)
    if BAN.search(unparsed):
        return None,'forbid'
    if re.search(r'[^\s,.!]',unparsed):
        return None,'unparsed'
    tags = [m.lastgroup for m in matches]
    events = [t for t in tags if t in ('miss','event')]
    times = [t for t in tags if t in ('before','after','at')]
    actions = [t for t in tags if t in ('shake','slow')]
    objects = [m.group() for m in matches if m.lastgroup=='object']
    if len(events)!=1 or len(actions)!=1 or len(times)>1 or len(objects)>1:
        return None,'ambiguous'
    slow = actions[0]=='slow'
    if objects and slow!=(objects[0] in ('시간을','time','playback')):
        return None,'object_conflict'
    if not objects and (not slow or '속도를' not in s):
        return None,'missing_object'
    when = {'before':1,'after':2}.get(times[0],0) if times else 0
    if events[0]=='miss' and when:
        return None,'ambiguous'
    return (int(events[0]=='miss'),when,int(slow),0),None


def interpret(model,text):
    weights,_ = model
    pred,_,_ = lang.infer(weights,[(text,0,0,0,0)],'full')
    slots = tuple(map(int,pred[0]))
    expected,reason = evidence(text)
    if reason:
        return slots,reason
    if slots[3] or slots!=expected:
        return slots,'model_conflict'
    return slots,None


FRESH = [
 ('카메라를 흔들어 줘, 공이 벽에 닿는 순간에.', '0000'),
 ('충돌 직후에 시간을 느리게 해 줘.', '0210'),
 ('벽에 닿기 전에 화면을 흔들어 주세요.', '0100'),
 ('충돌하지 않으면 화면을 흔들어 줘.', '1000'),
 ('Please shake the camera right after impact.', '0200'),
 ('Before the collision, slow down playback.', '0110'),
 ('When the ball misses the wall, shake the screen.', '1000'),
 ('Slow down time upon impact.', '0010')]
BLOCK = ['충돌 직후에 화면을 흔들지 마세요','충돌하면 화면을 흔들어 줘?','충돌 전과 후에 화면을 흔들어',
         '충돌 직후 화면을 흔들어 줘, 소리도 지워','충돌 직후에 화면을 흔들어 줘 그리고 시간을 느리게 해',
         '충돌하는 순간 화면을 빨갛게 해','화면을 흔들어 줘','충돌 직전 카메라를 느리게 해',
         'Do not shake the screen at impact.',"Don't slow down time before impact.",
         'Shake the screen after impact unless the ball is red.', 'Shake the camera before and after impact.',
         'If there is no collision, avoid camera shake.', 'Shake the screen after impact?',
         'Shake the screen at impact and delete the audio.', 'Please shake the time at impact.']


def main():
    models = lang.load(),vision.load()
    report = []
    with TemporaryDirectory() as tmp:
        for group,requests in [('previous',CASES),('fresh',FRESH),('blocked',[(t,None) for t in BLOCK])]:
            for text,gold in requests:
                positive = gold is not None and gold[-1]=='0'
                source = HERE/'verified12'/('before.mp4' if gold and gold[0]=='1' else 'after.mp4')
                target = Path(tmp)/f'{len(report)}.mp4'
                _,stop = editor.intent(models[0],text)
                slots,reason = interpret(models[0],text)
                code = ''.join(map(str,slots))
                row = editor.execute(models,text,source,target,interpret=interpret)
                if not positive:
                    assert reason and not target.exists(),text
                if target.exists():
                    assert positive and code==gold and row['status']=='verified'
                    anchor = 29 if gold[0]=='1' else 30
                    size = 5 if gold[2]=='0' else 12
                    start = anchor+[0,-size,1][int(gold[1])]
                    assert row['window']==[start,start+size-1]
                row.update(group=group,gold=gold,previous_allowed=stop is None,
                           written=target.exists(),requested=positive)
                report.append(row)
        for kind,status in [('before','condition_false'),('hidden','abstain_visibility'),
                            ('near','abstain_conflict')]:
            source = HERE/'verified12/before.mp4'
            if kind!='before':
                source = Path(tmp)/(kind+'.mp4')
                vision.clip(np.random.default_rng(2001),kind,int(kind=='near'),source)
            target = Path(tmp)/('guard-'+kind+'.mp4')
            row = editor.execute(models,FRESH[0][0],source,target,interpret=interpret)
            assert row['status']==status and not target.exists()
            row.update(group='visual_guard',written=False)
            report.append(row)
    for group in ('previous','fresh','blocked'):
        rows = [r for r in report if r['group']==group]
        print(group,len(rows),sum(r['requested'] for r in rows),sum(r['previous_allowed'] for r in rows),
              sum(r['written'] for r in rows),[r['status'] for r in rows])
    (HERE/'phase22-results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')


if __name__=='__main__':
    main()
