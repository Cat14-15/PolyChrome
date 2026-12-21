import unittest
from evidence import evidence,task_state
class EvidenceTests(unittest.TestCase):
 def test_unicode_and_source_value(self):
  x=evidence('Shift+R then K should compose 까.',"case 'r': j = 'ㄱ'; break;");self.assertEqual(x[0]['computed_initial'],'ㄲ');self.assertEqual(x[0]['actual_mapping'],'ㄱ');self.assertIn("case 'r'",x[0]['source_excerpt'])
 def test_unrelated_does_not_guess(self):self.assertEqual(evidence('Repair the profile.','return false;'),[])
 def test_null_case_only_when_requested(self):
  s='name = (name ?? "").Trim().Substring(0, Math.Min(name.Length, MaxName));'
  self.assertEqual(evidence('name must be limited',s),[]);self.assertEqual(evidence('null name becomes empty',s)[0]['source_lines'],[s])
 def test_state_hash_tracks_current_code(self):
  a=task_state('goal','A.cs','M','source A','body','failed','actual');b=task_state('goal','A.cs','M','source B','body','failed','actual');self.assertNotEqual(a['source_sha256'],b['source_sha256']);self.assertEqual(a['actual_feedback'],'actual')
if __name__=='__main__':unittest.main()
