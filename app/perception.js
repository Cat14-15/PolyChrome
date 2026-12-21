'use strict'
const policy = require('../experiments/genesis/perception/policy.cjs')

function changes(before, after) {
  const {width,height}=after.getSize(), old=before.getSize()
  if(width!==old.width || height!==old.height) return null
  const a=before.toBitmap(), b=after.toBitmap()
  if(a.length!==width*height*4 || a.length!==b.length)return null
  const {score,regions}=locate(tileDeltas(a,b,width,height),width,height)
  const crops=[]
  for(const {x,y,w,h} of regions){
    const rect={x,y,width:w,height:h}
    crops.push(before.crop(rect),after.crop(rect))
  }
  return {score,regions,crops}
}

function tileDeltas(a,b,width,height) {
  const tiles=[]
  for(let y=0;y<height;y+=32)for(let x=0;x<width;x+=32){
    const w=Math.min(32,width-x),h=Math.min(32,height-y)
    let sum=0
    for(let j=y;j<y+h;j++){
      for(let i=(j*width+x)*4,end=i+w*4;i<end;i+=4){
        sum+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])
      }
    }
    tiles.push({x,y,w,h,delta:sum/(w*h*765)})
  }
  return tiles
}

function locate(tiles,width,height) {
  const {indices,score}=policy.detectChange(tiles)
  const regions=policy.selectRegions(tiles,indices,{width,height,maxRegions:2})
  return {score,regions}
}

function frames({samples,limit}){
  if(!Array.isArray(samples)||samples.length>72||!Number.isInteger(limit)||limit<1||limit>24)throw Error('invalid frames')
  return policy.selectFrames(samples,limit)
}
function timeline({times,captions=[],segments=[]}){
  const speech=segments.map(s=>({start:s.t0*1000,end:s.t1*1000,text:s.text}))
  return policy.alignEvidence(times.map(t=>({t:Math.round(t*1000)})),captions,speech,0)
    .map(({t,captionIndices,speechIndices},i)=>{
      const lines=[...captionIndices.map(j=>'자막 '+captions[j].text),...speechIndices.map(j=>'발화 '+speech[j].text)]
      return lines.length?'장면 '+(i+1)+' ('+t+'ms) '+lines.join(' / ').slice(0,160):''
    }).filter(Boolean).join('\n')
}
module.exports={changes,frames,timeline,tileDeltas,locate}
