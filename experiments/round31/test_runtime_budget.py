import unittest
from runtime_budget import UsageError,assess
class BudgetTests(unittest.TestCase):
 def setUp(self):self.u={'prompt_tokens':3000,'completion_tokens':500,'total_tokens':3500,'prompt_tokens_details':{'cached_tokens':1000}}
 def test_threshold_includes_reserve_and_margin(self):self.assertTrue(assess(self.u,context_limit=4096,next_response_reserve=500,safety_margin=96)['rollover_recommended'])
 def test_cached_tokens_not_double_counted(self):self.assertFalse(assess(self.u,context_limit=4096,next_response_reserve=400,safety_margin=100)['rollover_recommended'])
 def test_missing_and_inconsistent_usage_rejected(self):
  self.assertRaises(UsageError,assess,{},context_limit=4096,next_response_reserve=1,safety_margin=1)
  self.assertRaises(UsageError,assess,dict(self.u,total_tokens=7),context_limit=4096,next_response_reserve=1,safety_margin=1)
 def test_invalid_cached_and_boolean_rejected(self):
  self.assertRaises(UsageError,assess,dict(self.u,prompt_tokens_details={'cached_tokens':4000}),context_limit=4096,next_response_reserve=1,safety_margin=1)
  self.assertRaises(UsageError,assess,dict(self.u,completion_tokens=True),context_limit=4096,next_response_reserve=1,safety_margin=1)
if __name__=='__main__':unittest.main()
