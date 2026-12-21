"""Optional per-token gated residual experts, preserving a true base bypass."""
import pathlib,sys
import torch
from torch import nn
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'unity_experts'))
from expert_layer import ExpertAdapter

class GatedExpertAdapter(ExpertAdapter):
    def __init__(self,base,width,rank=16,experts=4,top_k=2,gate_bias=-3.0):
        super().__init__(base,width,rank,experts,top_k)
        self.gate=nn.Linear(width,1)
        nn.init.zeros_(self.gate.weight)
        nn.init.constant_(self.gate.bias,gate_bias)
        self.expert_strength=1.0

    def forward(self,x):
        base=self.base(x)
        if not self.enabled or self.expert_strength==0:return base
        if x.shape[-1]!=self.width:raise ValueError('unexpected hidden dimension')
        flat=x.reshape(-1,self.width).to(self.router.weight.dtype)
        indices,weights,chosen=self.route(self.router(flat))
        weights=weights.to(flat.dtype)
        delta=torch.zeros_like(flat)
        for expert in range(len(self.down)):
            token,slot=((indices==expert)&chosen).nonzero(as_tuple=True)
            if token.numel()==0:continue
            values=self.up[expert](self.down[expert](flat[token]))*weights[token,slot,None]
            delta=delta.index_add(0,token,values)
        gate=torch.sigmoid(self.gate(flat)).to(flat.dtype)*self.expert_strength
        return base+(gate*delta).reshape_as(x).to(base.dtype)

def install(model,layers,rank=16,experts=4,top_k=2):
    stack=model.model.language_model.layers
    if not layers or len(set(layers))!=len(layers) or any(i<0 or i>=len(stack) for i in layers):raise ValueError('invalid layer selection')
    width=model.config.text_config.hidden_size
    device=model.get_input_embeddings().weight.device
    for i in layers:
        if isinstance(stack[i].mlp,ExpertAdapter):raise ValueError('already installed')
        wrapper=GatedExpertAdapter(stack[i].mlp,width,rank,experts,top_k)
        for part in (wrapper.router,wrapper.down,wrapper.up,wrapper.gate):part.to(device=device,dtype=torch.bfloat16)
        stack[i].mlp=wrapper
