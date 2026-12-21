import json,pathlib,tempfile,unittest
from clm import ContextError,budget,create_snapshot,restore,write_source

class SnapshotTests(unittest.TestCase):
 def setUp(self):
  self.d=tempfile.TemporaryDirectory();self.p=pathlib.Path(self.d.name);self.record={'task_id':'x','engine_version':'6000','request':'keep 5 seconds and null check','allowed':['A.cs|A.Go'],'files':{'A.cs':'class A {}'},'recent':'continue','history':['earlier unrelated example used 2 seconds','current task says 5 seconds']};self.ref=write_source(self.p,self.record);create_snapshot(self.p,self.ref)
 def tearDown(self):self.d.cleanup()
 def test_exact_restore(self):self.assertEqual(restore(self.p),{k:v for k,v in self.record.items() if k!='history'})
 def test_old_history_does_not_replace_current_requirement(self):
  self.assertIn('5 seconds',restore(self.p)['request']);self.assertNotIn('history',restore(self.p));self.assertIn('2 seconds',(self.p/'source.json').read_text())
 def test_missing_or_changed_snapshot_field_rejected(self):
  p=self.p/'snapshot.json';x=json.loads(p.read_text());x['request']='keep 2 seconds';p.write_text(json.dumps(x));self.assertRaises(ContextError,restore,self.p)
 def test_deleted_required_field_rejected(self):
  p=self.p/'snapshot.json';x=json.loads(p.read_text());del x['allowed'];p.write_text(json.dumps(x));self.assertRaises(ContextError,restore,self.p)
 def test_source_tamper_rejected(self):
  (self.p/'source.json').write_text('{}');self.assertRaises(ContextError,restore,self.p)
 def test_outside_reference_rejected(self):
  p=self.p/'snapshot.json';x=json.loads(p.read_text());x['source_ref']['path']='../outside';p.write_text(json.dumps(x));self.assertRaises(ContextError,restore,self.p)
 def test_no_overwrite_original_or_snapshot(self):
  self.assertRaises(ContextError,write_source,self.p,self.record);self.assertRaises(ContextError,create_snapshot,self.p,self.ref)
 def test_reservation_threshold_and_invalid_budget(self):
  self.assertFalse(budget(999,1000,2100,100)['rollover_required']);self.assertTrue(budget(1000,1000,2100,100)['rollover_required']);self.assertRaises(ContextError,budget,-1,1,10)
if __name__=='__main__':unittest.main()
