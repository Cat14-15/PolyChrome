"""Create attributed real-code mutations; no change to the downloaded original."""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
SRC = ROOT/'experiments/round14/external/justiceiro-unity-5ca713de52292c5c4aa15729e338dfbe75a0e898'
OUT = ROOT/'experiments/round15/mutants'
OUT.mkdir(parents=True, exist_ok=True)
sources = {
    'PlayerHealth.cs':SRC/'Assets/Scripts/Player/PlayerHealth.cs',
    'Barreira.cs':SRC/'Assets/Scripts/Level/Barreira.cs',
}
cases = [
    ('heal_cap','PlayerHealth.cs','Curar','vida = Mathf.Min(teto, vida + qtd);','vida = vida + qtd;','Positive healing must not exceed the selected maximum.'),
    ('overheal','PlayerHealth.cs','Curar','float teto = permiteExcedente ? vidaExcedenteMax : vidaMax;','float teto = vidaMax;','When permiteExcedente is true, use vidaExcedenteMax rather than vidaMax.'),
    ('armor','PlayerHealth.cs','ReceberDano','float absorvido = Mathf.Min(colete, dano * 0.6f);','float absorvido = 0f;','Armor absorbs 60 percent of incoming damage, limited by available armor.'),
    ('negative','PlayerHealth.cs','ReceberDano','if (Morto || dano <= 0f) return;','if (Morto) return;','Ignore damage when the player is dead or the damage amount is nonpositive.'),
    ('lethal','PlayerHealth.cs','ReceberDano','vida = 0f;','vida = 1f;','Lethal damage sets vida to zero and marks the player dead.'),
    ('close','Barreira.cs','Fechar','alvo = posFechada;','alvo = posAberta;','Fechar marks the barrier closed and sets the target to posFechada.'),
    ('open','Barreira.cs','Abrir','alvo = posAberta;','alvo = posFechada;','Abrir marks the barrier open and sets the target to posAberta.'),
]

def method_text(text, method):
    start=text.index('public void '+method+'(')
    brace=text.index('{',start); depth=0
    for i in range(brace,len(text)):
        if text[i]=='{': depth+=1
        elif text[i]=='}':
            depth-=1
            if depth==0: return text[start:i+1]
    raise ValueError('Unbalanced method: '+method)

def main():
    previous=[json.loads(line) for line in (ROOT/'training/round14_train.jsonl').read_text(encoding='utf-8').splitlines() if line.strip()]
    rows=list(previous)
    for ident, filename, method, old, new, requirement in cases:
        original=sources[filename].read_text(encoding='utf-8')
        if original.count(old)!=1: raise ValueError('Mutation must match exactly once: '+ident)
        mutated=original.replace(old,new,1)
        case_dir=OUT/ident; case_dir.mkdir(exist_ok=True)
        (case_dir/filename).write_text(mutated,encoding='utf-8')
        target=method_text(original,method); broken=method_text(mutated,method)
        prompt=('Fix the following method from an existing Unity C# game. Preserve the public method signature and referenced fields and calls. '
                'Return only one valid JSON object with the single key "method" and the complete corrected method source as its string value. '
                'Requirements: '+requirement+'\nClass: Justiceiro.'+filename[:-3]+'. The other referenced fields, properties and methods already exist.\nMethod:\n'+broken)
        rows.append({'messages':[{'role':'user','content':prompt},{'role':'assistant','content':json.dumps({'method':target},ensure_ascii=False)}], 'case':ident, 'source':'FelipeFeerreira/justiceiro-unity MIT, commit 5ca713de52292c5c4aa15729e338dfbe75a0e898; artificial mutation', 'source_file':str(sources[filename].relative_to(ROOT)), 'mutation':'artificial, not a reported defect'})
    data=ROOT/'training/round15_train.jsonl'
    data.write_text(''.join(json.dumps(row,ensure_ascii=False)+'\n' for row in rows),encoding='utf-8')
    (OUT/'manifest.json').write_text(json.dumps([{'id':x[0],'file':x[1]} for x in cases],indent=2),encoding='utf-8')
    print('Training records:',len(rows),'original game mutations:',len(cases))

if __name__=='__main__': main()
