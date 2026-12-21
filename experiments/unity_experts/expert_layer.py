"""Experimental sparse low-rank experts around an existing feed-forward layer.

The original layer remains intact; each token uses only the selected experts.
This is not supported by the existing llama.cpp/GGUF runtime.
"""
import torch
from torch import nn


class ExpertAdapter(nn.Module):
    def __init__(self, base, width, rank=16, experts=4, top_k=2):
        super().__init__()
        if width <= 0 or rank <= 0 or experts <= 0 or not 1 <= top_k <= experts:
            raise ValueError('invalid expert dimensions')
        self.base = base
        self.width, self.rank, self.top_k = width, rank, top_k
        self.enabled = True
        self.routing_mode = 'fixed'
        self.probability_mass = 0.75
        self.minimum_experts = 1
        self.track_routing = False
        self.routing_counts = None
        self.router = nn.Linear(width, experts, bias=False)
        self.down = nn.ModuleList(nn.Linear(width, rank, bias=False) for _ in range(experts))
        self.up = nn.ModuleList(nn.Linear(rank, width, bias=False) for _ in range(experts))
        for p in self.base.parameters(): p.requires_grad_(False)
        # Initially all expert contributions are zero, preserving the base output.
        for layer in self.up: nn.init.zeros_(layer.weight)

    def route(self, logits):
        if self.routing_mode == 'fixed':
            scores, indices = logits.float().topk(self.top_k, dim=-1)
            return indices, torch.softmax(scores, dim=-1), torch.ones_like(indices, dtype=torch.bool)
        if self.routing_mode != 'adaptive' or not 0 < self.probability_mass <= 1 or not 1 <= self.minimum_experts <= len(self.down):
            raise ValueError('invalid routing configuration')
        scores, indices = logits.float().sort(dim=-1, descending=True)
        probabilities = torch.softmax(scores, dim=-1)
        previous_mass = probabilities.cumsum(dim=-1) - probabilities
        chosen = previous_mass < self.probability_mass
        chosen[..., :self.minimum_experts] = True
        weights = probabilities * chosen
        weights = weights / weights.sum(dim=-1, keepdim=True)
        return indices, weights, chosen

    def forward(self, x):
        base = self.base(x)
        if not self.enabled: return base
        if x.shape[-1] != self.width: raise ValueError('unexpected hidden dimension')
        flat = x.reshape(-1, self.width).to(self.router.weight.dtype)
        indices, weights, chosen = self.route(self.router(flat))
        if self.track_routing:
            counts = torch.bincount(chosen.sum(dim=-1), minlength=len(self.down) + 1).detach()
            self.routing_counts = counts if self.routing_counts is None else self.routing_counts + counts
        weights = weights.to(flat.dtype)
        delta = torch.zeros_like(flat)
        for expert in range(len(self.down)):
            token, slot = ((indices == expert) & chosen).nonzero(as_tuple=True)
            if token.numel() == 0: continue
            values = self.up[expert](self.down[expert](flat[token])) * weights[token, slot, None]
            delta = delta.index_add(0, token, values)
        return base + delta.reshape_as(x).to(base.dtype)


def install(model, layers, rank=16, experts=4, top_k=2):
    """Wrap selected text-model MLPs, leaving all other layers unchanged."""
    stack = model.model.language_model.layers
    if not layers or len(set(layers)) != len(layers) or any(i < 0 or i >= len(stack) for i in layers):
        raise ValueError('invalid layer selection')
    width = model.config.text_config.hidden_size
    device = model.get_input_embeddings().weight.device
    for i in layers:
        if isinstance(stack[i].mlp, ExpertAdapter): raise ValueError('already installed')
        wrapper = ExpertAdapter(stack[i].mlp, width, rank, experts, top_k)
        # Only new modules are moved/cast; never recast quantized base weights.
        wrapper.router.to(device=device, dtype=torch.bfloat16)
        wrapper.down.to(device=device, dtype=torch.bfloat16)
        wrapper.up.to(device=device, dtype=torch.bfloat16)
        stack[i].mlp = wrapper


def expert_state(model):
    return {n: p.detach().cpu().contiguous() for n,p in model.named_parameters() if p.requires_grad}
