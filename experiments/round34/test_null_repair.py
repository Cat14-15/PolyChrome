import unittest
from null_repair import propose,Unsupported
class NarrowRuleTests(unittest.TestCase):
 def setUp(self):
  self.src='using System;\npublic class P { public string name = "";\n void M() {\n  name = (name ?? "").Trim().Substring(0, Math.Min(15, name.Length));\n }\n}'
  self.req='null name becomes empty and limit 15';self.fail='NullReferenceException'
 def test_observed_pattern_splits_assignment(self):
  x=propose(self.src,self.req,self.fail);self.assertIn('name = (name ?? "").Trim();',x['new']);self.assertIn('name = name.Substring',x['new'])
 def test_refuse_without_actual_null_failure(self):self.assertRaises(Unsupported,propose,self.src,self.req,'different failure')
 def test_refuse_unknown_limit(self):self.assertRaises(Unsupported,propose,self.src,'null name','NullReferenceException')
 def test_refuse_property_or_different_source(self):self.assertRaises(Unsupported,propose,self.src.replace('public string name = "";','public string name {get; set;}'),self.req,self.fail)
 def test_refuse_ambiguous_occurrences(self):self.assertRaises(Unsupported,propose,self.src.replace(' }\n}', '  name = (name ?? "").Trim().Substring(0, Math.Min(15, name.Length));\n }\n}'),self.req,self.fail)
if __name__=='__main__':unittest.main()
