"""Ten-expert research layer, preserving existing MLP weights and checkpoints."""
import torch
from torch import nn


class TenExpertAdapter(nn.Module):
    def __init__(self, base, width, rank=16, probability_mass=.75):
        super().__init__()
        if width <= 0 or rank <= 0 or not 0 < probability_mass <= 1:
            raise ValueError('invalid dimensions or probability mass')
        self.base, self.width, self.rank = base, width, rank
        self.probability_mass, self.minimum_experts = probability_mass, 1
        self.minimum_new_experts = 1
        self.enabled, self.explore_new = True, False
        self.track_routing, self.routing_counts, self.expert_counts = False, None, None
        self.router = nn.Linear(width, 10, bias=True)
        self.down = nn.ModuleList(nn.Linear(width, rank, bias=False) for _ in range(10))
        self.up = nn.ModuleList(nn.Linear(rank, width, bias=False) for _ in range(10))
        for p in self.base.parameters(): p.requires_grad_(False)
        for layer in self.up: nn.init.zeros_(layer.weight)
        with torch.no_grad():
            self.router.bias[:4].zero_(); self.router.bias[4:].fill_(-2.0)
            self.router.weight[4:].zero_()

    def route(self, logits, explore=False):
        if logits.shape[-1] != 10 or not 1 <= self.minimum_experts <= 10 or not 0 <= self.minimum_new_experts <= 6 or not 0 < self.probability_mass <= 1:
            raise ValueError('invalid routing configuration')
        scores, indices = logits.float().sort(dim=-1, descending=True)
        probabilities = torch.softmax(scores, dim=-1)
        chosen = probabilities.cumsum(dim=-1) - probabilities < self.probability_mass
        chosen[..., :self.minimum_experts] = True
        if self.minimum_new_experts:
            is_new = indices >= 4
            chosen = chosen | (is_new & (is_new.cumsum(dim=-1) <= self.minimum_new_experts))
        if explore:
            # Deterministic across checkpoint recomputation, training only.
            extra = 4 + torch.arange(indices.shape[0], device=indices.device) % 6
            chosen = chosen | (indices == extra[:, None])
        # Do not renormalize the selected set. A top-1 choice retains router
        # gradients, and adding an expert leaves existing contribution weights
        # unchanged for identical logits.
        weights = probabilities * chosen
        return indices, weights, chosen

    def forward(self, x):
        base = self.base(x)
        if not self.enabled: return base
        if x.shape[-1] != self.width: raise ValueError('unexpected hidden dimension')
        flat=x.reshape(-1,self.width).to(self.router.weight.dtype)
        indices,weights,chosen=self.route(self.router(flat),explore=self.training and self.explore_new)
        if self.track_routing:
            counts=torch.bincount(chosen.sum(-1),minlength=11).detach()
            hits=torch.bincount(indices[chosen],minlength=10).detach()
            self.routing_counts=counts if self.routing_counts is None else self.routing_counts+counts
            self.expert_counts=hits if self.expert_counts is None else self.expert_counts+hits
        delta=torch.zeros_like(flat)
        for expert in range(10):
            token,slot=((indices==expert)&chosen).nonzero(as_tuple=True)
            if token.numel()==0: continue
            values=self.up[expert](self.down[expert](flat[token]))*weights[token,slot,None].to(flat.dtype)
            delta=delta.index_add(0,token,values)
        return base+delta.reshape_as(x).to(base.dtype)


def install(model, layers, rank=16, probability_mass=.75):
    stack=model.model.language_model.layers
    if not layers or len(set(layers))!=len(layers) or any(i<0 or i>=len(stack) for i in layers):raise ValueError('invalid layer selection')
    width=model.config.text_config.hidden_size;device=model.get_input_embeddings().weight.device
    for i in layers:
        wrapper=TenExpertAdapter(stack[i].mlp,width,rank,probability_mass)
        wrapper.router.to(device=device,dtype=torch.bfloat16)
        wrapper.down.to(device=device,dtype=torch.bfloat16);wrapper.up.to(device=device,dtype=torch.bfloat16)
        stack[i].mlp=wrapper


def initialize_legacy(model, state, layers):
    params=dict(model.named_parameters());seen=set()
    with torch.no_grad():
        for layer in layers:
            prefix=f'model.language_model.layers.{layer}.mlp.'
            router=prefix+'router.weight'
            if router not in state or router not in params or state[router].shape[0]!=4:raise ValueError('legacy router mismatch')
            params[router][:4].copy_(state[router].to(params[router].device,dtype=params[router].dtype));seen.add(router)
            for i in range(4):
                for kind in ('down','up'):
                    name=prefix+f'{kind}.{i}.weight'
                    if name not in state or name not in params or params[name].shape!=state[name].shape:raise ValueError('legacy expert mismatch')
                    params[name].copy_(state[name].to(params[name].device,dtype=params[name].dtype));seen.add(name)
    if seen!=set(state):raise ValueError('unexpected legacy checkpoint parameters')
