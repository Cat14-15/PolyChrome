"""106. Export research weights for offline Electron inference."""
from phase96_100 import *
import numpy as np
from shutil import copyfile
app=H.parents[1]/'app'
weights=torch.load(H/'luma100.pt',map_location='cpu',weights_only=True)
with np.load(H/'phase88-router.npz') as net:
    router={k:net[k].tolist() for k in net.files}
bundle=dict(luma={k:t.tolist() for k,t in weights.items()},router=router,table=json.loads((H/'phase77-results.json').read_text(encoding='utf8')))
(app/'genesis-weights.json').write_text(json.dumps(bundle,ensure_ascii=False,separators=(',',':')),encoding='utf8')
copyfile(H/'luma-symbol.png',app/'renderer/assets/head-luma.png')
