'use strict';
const {execFile}=require('child_process');
const {promisify}=require('util');
const path=require('path'),fs=require('fs');
const {findFfmpeg,kindOf,probe}=require('./videoedit');

async function montage({files,request,dir,signal,music}){
  const ff=findFfmpeg();
  if(!ff)throw Error('FFmpeg를 찾지 못했어요.');
  const time=[...request.matchAll(/(\d+(?:\.\d+)?)\s*(초|분|seconds?)/gi)].at(-1);
  const duration=time?Number(time[1])*(time[2]==='분'?60:1):30;
  if(duration<2||duration>180)throw Error('사진 소개 영상은 2~180초까지 지원해요.');
  if(!files.length)throw Error('사용할 사진이나 영상을 찾지 못했어요.');
  const sources=files.slice(0,Math.min(24,Math.floor(duration*2)));
  const vertical=/세로|릴스|9:16|쇼츠/.test(request);
  const [w,h]=vertical?[720,1280]:[1280,720];
  const args=['-v','error','-nostdin','-n','-filter_complex_threads','2'],filters=[];
  const fps=30;
  for(const [i,file] of sources.entries()){
    signal.throwIfAborted();
    const frames=Math.round((i+1)*duration*fps/sources.length)-Math.round(i*duration*fps/sources.length);
    const still=kindOf(file)==='image';
    if(!still)args.push('-stream_loop','-1');
    args.push('-i',file);
    const motion=still?"zoompan=z='1+0.055*on/"+frames+"':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':s="+w+'x'+h+':d='+frames+':fps=30':'fps=30';
    filters.push('['+i+':v]scale='+w+':'+h+':force_original_aspect_ratio=decrease,pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,'+motion+',trim=end_frame='+frames+',setpts=N/(30*TB),setsar=1,fade=in:s=0:n=5,fade=out:s='+(frames-5)+':n=5[v'+i+']');
  }
  filters.push(sources.map((_,i)=>'[v'+i+']').join('')+'concat=n='+sources.length+':v=1:a=0[v]');
  if(music)args.push('-stream_loop','-1','-i',music);
  args.push('-filter_complex',filters.join(';'),'-map','[v]');
  if(music)args.push('-map',sources.length+':a:0','-af','afade=t=out:st='+(duration-1)+':d=1','-c:a','aac');
  const file=path.join(dir,'Intro-'+require('crypto').randomUUID()+'.mp4');
  try{
    await promisify(execFile)(ff,[...args,'-t',String(duration),'-c:v','libx264','-preset','veryfast','-movflags','+faststart',file],{windowsHide:true,signal,timeout:240000});
    const info=await probe(file);
    if(Math.abs(info.duration-duration)>.2||!info.duration||(music&&!info.hasAudio))throw Error('duration');
    return {file,duration,count:sources.length};
  }catch(e){
    fs.rmSync(file,{force:true}); signal.throwIfAborted();
    throw Error('영상 변환에 실패했어요. 사진이나 원본 영상의 형식을 확인해 주세요.');
  }
}
module.exports={montage};
