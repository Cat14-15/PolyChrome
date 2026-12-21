import unittest
import torch
from gated_expert import GatedExpertAdapter

class GatedTests(unittest.TestCase):
    def test_exact_bypass_and_trainable_gate(self):
        torch.manual_seed(41)
        base=torch.nn.Linear(8,8)
        model=GatedExpertAdapter(base,8,rank=3,experts=4,top_k=2)
        for layer in model.up:torch.nn.init.normal_(layer.weight)
        x=torch.randn(2,4,8)
        expected=base(x)
        model.enabled=False
        self.assertTrue(torch.equal(model(x),expected))
        model.enabled=True;model.expert_strength=0
        self.assertTrue(torch.equal(model(x),expected))
        model.expert_strength=1
        y=model(x);self.assertFalse(torch.equal(y,expected))
        y.square().mean().backward()
        self.assertGreater(model.gate.bias.grad.abs().item(),0)
        self.assertTrue(all(p.grad is None for p in base.parameters()))

if __name__=='__main__':unittest.main()
