import unittest
import torch
from refiner import SharedDepthStack, SharedRefiner

class RefinerTests(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(42)
        self.model = SharedRefiner(32, 48, 4).eval()
        self.x = torch.randn(2, 6, 32)

    def test_bypass_exact_and_no_parameters_added_by_repetition(self):
        result, cache = self.model(self.x, steps=0)
        self.assertTrue(torch.equal(result, self.x)); self.assertEqual(cache, ())
        before = sum(p.numel() for p in self.model.parameters())
        self.model(self.x, steps=2)
        self.assertEqual(before, sum(p.numel() for p in self.model.parameters()))

    def test_full_and_incremental_match_at_two_steps(self):
        with torch.no_grad():
            full, _ = self.model(self.x, steps=2)
            cache = None; pieces = []
            for token in self.x.split(1, dim=1):
                part, cache = self.model(token, steps=2, cache=cache); pieces.append(part)
        torch.testing.assert_close(torch.cat(pieces, dim=1), full, atol=1e-5, rtol=1e-5)
        self.assertEqual(len(cache), 2); self.assertEqual(cache[0][0].shape[2], 6)

    def test_future_tokens_do_not_change_past(self):
        changed = self.x.clone(); changed[:, 4:] += 100
        with torch.no_grad():
            a, _ = self.model(self.x, steps=2); b, _ = self.model(changed, steps=2)
        torch.testing.assert_close(a[:, :4], b[:, :4], atol=1e-6, rtol=1e-6)

    def test_new_block_receives_gradients(self):
        result, _ = self.model(self.x, steps=2)
        result.square().mean().backward()
        self.assertGreater(self.model.qkv.weight.grad.abs().sum().item(), 0)
        self.assertGreater(self.model.ffn[0].weight.grad.abs().sum().item(), 0)

    def test_cache_step_count_cannot_change_midstream(self):
        _, cache = self.model(self.x[:, :1], steps=1)
        with self.assertRaises(ValueError): self.model(self.x[:, 1:2], steps=2, cache=cache)

    def test_shared_depth_reduces_block_parameters_and_keeps_stage_caches(self):
        shared = SharedDepthStack(32, 48, 4, [0, 1, 0, 1]).eval()
        separate = SharedDepthStack(32, 48, 4, [0, 1, 2, 3]).eval()
        self.assertEqual(sum(p.numel() for p in shared.parameters()) * 2,
                         sum(p.numel() for p in separate.parameters()))
        with torch.no_grad():
            full, _ = shared(self.x); cache = None; pieces = []
            for token in self.x.split(1, dim=1):
                part, cache = shared(token, cache); pieces.append(part)
        torch.testing.assert_close(torch.cat(pieces, dim=1), full, atol=1e-5, rtol=1e-5)
        self.assertEqual(len(cache), 4)
        self.assertNotEqual(cache[0][0][0].data_ptr(), cache[2][0][0].data_ptr())

if __name__ == '__main__': unittest.main(verbosity=2)
