from phase76_80 import read,save,test,median,H
import phase72_73 as server
import json

extra=[('자막은 추가하지 말고 엔딩 2초만 없애','A'),('Do not trim the clip. Remove subtitles.','B'),
       ('파일명은 유지하고 내레이션 잡음만 낮춰','C'),('배경음은 그대로 두고 완성본을 파일로 뽑아','D'),
       ('Keep the subtitles but remove the opening shot','A'),('음성은 유지하고 화면 하단 문구를 바꿔','B'),
       ('Keep captions intact and silence the soundtrack','C'),('No new cuts. Save the project as a video.','D')]
def run(label,files):
    folder=H/f'phase85-{label}'
    folder.mkdir(exist_ok=True)
    server.H=folder
    server.models=files
    inputs=[('처음 장면 잘라','A')]+test+extra
    server.benchmark(inputs,85,False)
    rows=json.loads((folder/'phase85-results.json').read_text(encoding='utf8'))
    assert len(rows)==len(inputs)
    data=rows[1:]
    times=[r['timings']['prompt_ms']+r['timings']['predicted_ms'] for r in data]
    return dict(correct=sum(r['reply']==r['gold'] for r in data),errors=[r['text'] for r in data if r['reply']!=r['gold']],median_ms=median(times),mean_ms=sum(times)/len(times),input_tokens=sum(r['usage']['prompt_tokens'] for r in data),output_tokens=sum(r['usage']['completion_tokens'] for r in data))
if __name__=='__main__':
    original=server.models
    assert read(84)['modified']<read(84)['original']
    out={}
    for label,files in [('keep256',sorted((H/'phase84-keep256').glob('*.gguf'))),('keep272',original)]:
        out[label]=run(label,files)
        print(label,out[label],flush=True)
        (H/'phase85-results.json').write_text(json.dumps(out,ensure_ascii=False,indent=2),encoding='utf8')
