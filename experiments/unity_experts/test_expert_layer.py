import unittest
import torch
from torch import nn
from expert_layer import ExpertAdapter

class ExpertTests(unittest.TestCase):
    def test_initial_output_exact_and_base_frozen(self):
        torch.manual_seed(42); base=nn.Linear(12, 12); x=torch.randn(2,3,12)
        expected=base(x).detach(); wrapped=ExpertAdapter(base,12,rank=3,experts=4,top_k=2)
        self.assertTrue(torch.equal(expected,wrapped(x)))
        self.assertTrue(all(not p.requires_grad for p in wrapped.base.parameters()))

    def test_only_routed_experts_receive_gradient(self):
        torch.manual_seed(1); layer=ExpertAdapter(nn.Identity(),8,rank=2,experts=4,top_k=2)
        with torch.no_grad():
            layer.router.weight.zero_();layer.router.weight[0].fill_(2);layer.router.weight[1].fill_(1)
        layer(torch.ones(3,8)).sum().backward()
        self.assertGreater(layer.up[0].weight.grad.abs().sum().item(),0)
        self.assertGreater(layer.up[1].weight.grad.abs().sum().item(),0)
        self.assertIsNone(layer.up[2].weight.grad);self.assertIsNone(layer.up[3].weight.grad)

    def test_router_receives_gradients_after_nonzero_experts(self):
        torch.manual_seed(4);layer=ExpertAdapter(nn.Identity(),8,rank=2,experts=4,top_k=2)
        with torch.no_grad():
            for up in layer.up: nn.init.normal_(up.weight,std=.1)
        layer(torch.randn(5,8)).square().sum().backward()
        self.assertGreater(layer.router.weight.grad.abs().sum().item(),0)

    def test_adaptive_selection_and_extra_expert_override(self):
        layer=ExpertAdapter(nn.Identity(),4,rank=2,experts=4,top_k=2)
        layer.routing_mode='adaptive';layer.probability_mass=.75
        logits=torch.tensor([[8.,0.,-1.,-2.],[0.,0.,0.,0.]])
        indices,weights,mask=layer.route(logits)
        self.assertEqual(mask.sum(dim=-1).tolist(),[1,3])
        torch.testing.assert_close(weights.sum(dim=-1),torch.ones(2))
        layer.minimum_experts=4
        self.assertEqual(layer.route(logits)[2].sum(dim=-1).tolist(),[4,4])

    def test_fixed_routing_remains_two(self):
        layer=ExpertAdapter(nn.Identity(),4,rank=2,experts=4,top_k=2)
        self.assertEqual(layer.route(torch.randn(5,4))[2].sum(dim=-1).tolist(),[2]*5)

if __name__=='__main__': unittest.main(verbosity=2)
