'use strict'
const path=require('node:path'),fs=require('node:fs')
function request(q){
 return /^(?:(?:연결된|현재|이)\s*)?(?:(?:유니티|언리얼|Unity|Unreal|Godot|고도)\s*)?프로젝트\s*(?:시작\s*(?:씬|맵)|설정|구성|진단)(?:을|를)?\s*(?:진단|확인|검사|분석|알려)?(?:해|해줘|해\s*주세요|줘)?[.!?\s]*$/i.test(String(q).trim())
}
function inspect(folder){
 const root=fs.realpathSync(folder)
 const within=p=>{const rel=path.relative(root,p);return !rel.startsWith('..')&&!path.isAbsolute(rel)}
 function file(rel){
  const p=path.resolve(root,rel)
  if(!within(p)||!fs.existsSync(p))return null
  const real=fs.realpathSync(p)
  return within(real)&&fs.statSync(real).isFile()?real:null
 }
 function read(rel){
  const p=file(rel)
  if(!p)return ''
  if(fs.statSync(p).size>2*1024*1024)throw Error('설정 파일이 2MB를 초과합니다.')
  return fs.readFileSync(p,'utf8').replace(/^\uFEFF/,'')
 }
 const show=(rel)=>rel+' · '+(file(rel)?'파일 확인':'파일 미확인')
 const version=read('ProjectSettings/ProjectVersion.txt').match(/^m_EditorVersion:\s*(\S+)/m)?.[1]
 if(version){
  const src=read('ProjectSettings/EditorBuildSettings.asset')
  const scenes=[...src.matchAll(/^\s*- enabled: 1\s*\r?\n\s*path: (.+)$/gm)].map(m=>m[1].trim().replace(/^["']|["']$/g,''))
  return ['Unity '+version,'기본 빌드 설정 활성 씬 '+scenes.length+'개',scenes.length?'첫 번째 씬 '+show(scenes[0]):'첫 번째 씬을 확인할 수 없습니다.','출처 ProjectSettings/EditorBuildSettings.asset'].join('\n')
 }
 const projects=fs.readdirSync(root).filter(s=>/\.uproject$/i.test(s)&&file(s))
 if(projects.length>1)return 'Unreal 프로젝트가 여러 개입니다. 대상 폴더를 구분해 주세요.'
 if(projects.length){
  const info=JSON.parse(read(projects[0]))
  const ini=read('Config/DefaultEngine.ini')
  const lines=['Unreal '+(info.EngineAssociation||'버전 미지정')+' · '+projects[0]]
  const section=ini.split(/^\s*\[/m).find(block=>block.startsWith('/Script/EngineSettings.GameMapsSettings]'))
  for(const [name,label] of [['GameDefaultMap','게임 기본 맵'],['EditorStartupMap','에디터 시작 맵']]){
   const value=section?.split(/\r?\n/).map(s=>s.trim()).findLast(s=>s.startsWith(name+'='))?.slice(name.length+1).trim()
   if(!value){lines.push(label+' · 프로젝트 설정 미지정');continue}
   const map=value.split('.')[0]
   const entry=map.startsWith('/Game/')&&!map.includes('..')?show('Content/'+map.slice(6)+'.umap'):value+' · 외부 패키지 미확인'
   lines.push(label+' '+entry)
  }
  lines.push('출처 Config/DefaultEngine.ini')
  return lines.join('\n')
 }
 const godot=read('project.godot')
 if(godot){
  const scene=godot.match(/^run\/main_scene="([^"]+)"/m)?.[1]
  return 'Godot · project.godot\n시작 씬 '+(scene?.startsWith('res://')?show(scene.slice(6)):scene||'미지정')
 }
 return 'Unity·Unreal·Godot 프로젝트 설정을 찾지 못했습니다.'
}
module.exports={inspect,request}
