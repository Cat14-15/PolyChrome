"""Shared-weight causal refinement block; standalone research prototype.

The input is an existing model's causal hidden states. This module does not
modify or load a language model and has not been trained for Unity.
"""
import math
import torch
from torch import nn


class SharedRefiner(nn.Module):
    def __init__(self, hidden_size, inner_size, heads=4):
        super().__init__()
        if hidden_size <= 0 or inner_size <= 0 or heads <= 0 or hidden_size % heads:
            raise ValueError('invalid dimensions')
        self.hidden_size, self.heads = hidden_size, heads
        self.pre_attention = nn.LayerNorm(hidden_size)
        self.pre_ffn = nn.LayerNorm(hidden_size)
        self.qkv = nn.Linear(hidden_size, hidden_size * 3, bias=False)
        self.out = nn.Linear(hidden_size, hidden_size, bias=False)
        self.ffn = nn.Sequential(nn.Linear(hidden_size, inner_size, bias=False), nn.GELU(),
                                 nn.Linear(inner_size, hidden_size, bias=False))
        # Nonzero initialization allows gradients to reach the block immediately.
        self.attention_gate = nn.Parameter(torch.tensor(0.01))
        self.ffn_gate = nn.Parameter(torch.tensor(0.01))

    def forward(self, hidden, steps=1, cache=None):
        if hidden.ndim != 3 or hidden.shape[-1] != self.hidden_size or hidden.shape[1] == 0:
            raise ValueError('expected nonempty [batch, sequence, hidden]')
        if type(steps) is not int or steps < 0:
            raise ValueError('steps must be a nonnegative integer')
        if steps == 0:
            if cache not in (None, ()): raise ValueError('bypass cannot reuse refinement cache')
            return hidden, ()
        if cache is not None and len(cache) != steps:
            raise ValueError('cache must have one entry per refinement step')
        batch, length, width = hidden.shape
        dim = width // self.heads
        new_cache = []
        for index in range(steps):
            norm = self.pre_attention(hidden)
            q, k, v = self.qkv(norm).chunk(3, dim=-1)
            def split(x): return x.reshape(batch, length, self.heads, dim).transpose(1, 2)
            q, k, v = split(q), split(k), split(v)
            past = 0
            if cache is not None:
                pk, pv = cache[index]
                if pk.ndim != 4 or pk.shape != pv.shape or pk.shape[:2] != (batch, self.heads) or pk.shape[-1] != dim:
                    raise ValueError('invalid refinement cache shape')
                past = pk.shape[2]
                k = torch.cat((pk, k), dim=2); v = torch.cat((pv, v), dim=2)
            new_cache.append((k, v))
            scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(dim)
            query_positions = torch.arange(past, past + length, device=hidden.device)
            key_positions = torch.arange(past + length, device=hidden.device)
            scores = scores.masked_fill(key_positions[None, :] > query_positions[:, None], float('-inf'))
            attended = torch.matmul(torch.softmax(scores.float(), dim=-1).to(v.dtype), v)
            attended = attended.transpose(1, 2).contiguous().reshape(batch, length, width)
            hidden = hidden + torch.tanh(self.attention_gate).to(hidden.dtype) * self.out(attended)
            hidden = hidden + torch.tanh(self.ffn_gate).to(hidden.dtype) * self.ffn(self.pre_ffn(hidden))
        return hidden, tuple(new_cache)


class SharedDepthStack(nn.Module):
    """Multiple causal computation stages backed by a smaller bank of blocks.

    Every stage maintains its own cache even when two stages share weights.
    This experimental stack does not replace Qwen's hybrid attention blocks.
    """
    def __init__(self, hidden_size, inner_size, heads, stage_to_block):
        super().__init__()
        if not stage_to_block or any(type(i) is not int or i < 0 for i in stage_to_block):
            raise ValueError('invalid stage mapping')
        if set(stage_to_block) != set(range(max(stage_to_block) + 1)):
            raise ValueError('block indices must be contiguous and used')
        self.stage_to_block = tuple(stage_to_block)
        self.blocks = nn.ModuleList(SharedRefiner(hidden_size, inner_size, heads)
                                    for _ in range(max(stage_to_block) + 1))

    def forward(self, hidden, cache=None):
        if cache is not None and len(cache) != len(self.stage_to_block):
            raise ValueError('cache must have one entry per stage')
        next_cache = []
        for stage, index in enumerate(self.stage_to_block):
            hidden, state = self.blocks[index](hidden, steps=1, cache=None if cache is None else cache[stage])
            next_cache.append(state)
        return hidden, tuple(next_cache)
