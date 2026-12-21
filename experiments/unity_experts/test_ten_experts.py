import unittest
import torch
from torch import nn
from ten_experts import TenExpertAdapter

class TenExpertTests(unittest.TestCase):
    def test_ten_and_exact_zero_initial_contribution(self):
        torch.manual_seed(0);base=nn.Linear(8,8);x=torch.randn(2,5,8);y=base(x).detach()
        m=TenExpertAdapter(base,8,rank=3);self.assertEqual(len(m.down),10);self.assertTrue(torch.equal(y,m(x)))

    def test_single_choice_router_has_gradient(self):
        m=TenExpertAdapter(nn.Identity(),4,rank=2);m.minimum_new_experts=0;logits=torch.tensor([[9.]+[0.]*9],requires_grad=True)
        _,weights,chosen=m.route(logits);self.assertEqual(int(chosen.sum()),1)
        weights.sum().backward();self.assertGreater(logits.grad.abs().sum().item(),0)

    def test_extra_selection_does_not_reduce_previous_weights(self):
        m=TenExpertAdapter(nn.Identity(),4,rank=2);logits=torch.tensor([[4.,3.,2.,1.,0.,0.,0.,0.,0.,0.]])
        idx,a,old=m.route(logits);m.minimum_experts=10;idx2,b,new=m.route(logits)
        self.assertTrue(torch.equal(idx,idx2));torch.testing.assert_close(a[old],b[old]);self.assertEqual(int(new.sum()),10)

    def test_exploration_covers_all_six_new_experts(self):
        m=TenExpertAdapter(nn.Identity(),4,rank=2);logits=torch.tensor([[4.,3.,2.,1.]+[-6.]*6]*6)
        idx,_,selected=m.route(logits,explore=True);self.assertTrue(set(idx[selected].tolist())>=set(range(4,10)))

    def test_new_expert_participates_without_reweighting_previous(self):
        m=TenExpertAdapter(nn.Identity(),4,rank=2);logits=torch.tensor([[4.,3.,2.,1.]+[-6.]*6])
        m.minimum_new_experts=0;idx,a,old=m.route(logits)
        m.minimum_new_experts=1;idx2,b,new=m.route(logits)
        self.assertTrue(torch.equal(idx,idx2));torch.testing.assert_close(a[old],b[old])
        self.assertTrue((idx2[new]>=4).any())

if __name__=='__main__':unittest.main(verbosity=2)
