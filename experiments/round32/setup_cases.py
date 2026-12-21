import json,pathlib,hashlib
H=pathlib.Path(__file__).resolve().parent;S=H/'project/Assets/DalmaruIntro/Scripts'
def make(id,request,terms,file,before,after,allowed):
 original=(S/file).read_text(encoding='utf-8-sig');n=original.count(before)
 if n!=1:raise ValueError(id+' expected exact unique mutation, found '+str(n))
 initial=original.replace(before,after,1);folder=H/'fixtures'/id;folder.mkdir(parents=True,exist_ok=False);(folder/file).write_text(initial,encoding='utf8');(folder/'original.txt').write_text(original,encoding='utf8')
 return dict(id=id,request=request,search_terms=terms,target=file,allowed=allowed,original_sha256=hashlib.sha256(original.encode()).hexdigest(),injected_sha256=hashlib.sha256(initial.encode()).hexdigest())
cases=[
 make('name_backspace','In character creation, deleting a single composing Korean consonant clears it but incorrectly reports that Backspace was not handled. Fix the behavior so an existing composition is handled while an empty composition remains unhandled. Preserve other typing behavior.',['Backspace'],'HangulComposer.cs','if (l >= 0) { l = -1; return true; }','if (l >= 0) { l = -1; return false; }',['HangulComposer.cs|HangulComposer.Backspace']),
 make('shift_key','In the Korean character name input, Shift+R then K should compose 까, while unshifted R then K should still compose 가 and other shift mappings must remain unchanged. Fix the keyboard mapping.',['shift','Composing'],'HangulComposer.cs',"case 'r': j = 'ㄲ';", "case 'r': j = 'ㄱ';",['HangulComposer.cs|HangulComposer.Feed']),
 make('profile_length','A restored player profile can retain names longer than 15 characters. Normalize a profile name by trimming whitespace and limiting it to 15 characters; null becomes empty. Preserve gender and other option normalization.',['MaxName','PlayerProfile'],'PlayerProfile.cs','if (name.Length > MaxName) name = name.Substring(0, MaxName);','// simulated regression: name length limit removed',['PlayerProfile.cs|PlayerProfile.Clamp'])]
(H/'cases.json').write_text(json.dumps(cases,indent=2,ensure_ascii=False),encoding='utf8');print('Frozen',len(cases),'game-code mutation tasks')

