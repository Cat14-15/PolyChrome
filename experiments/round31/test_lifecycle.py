import json,pathlib,tempfile,unittest
from lifecycle import StateError,capture,restore,sha

class LifecycleTests(unittest.TestCase):
 def setUp(self):
  self.d=tempfile.TemporaryDirectory();self.root=pathlib.Path(self.d.name)
  for p in ('work','evidence','snapshots'): (self.root/p).mkdir()
  self.source='public class A {}';(self.root/'work/A.cs').write_text(self.source,encoding='utf8');(self.root/'evidence/test.dll').write_bytes(b'dll bytes');(self.root/'evidence/unity.log').write_text('R22_PASS task\n',encoding='utf8')
  (self.root/'task.json').write_text(json.dumps({'task_id':'task','engine_version':'6000','request':'preserve requirements','allowed':['A.cs|A.M'],'files':{'A.cs':'stale original'},'history':['earlier message']}),encoding='utf8')
  row={'cases':{'task':{'status':'pass','reviewed_dll_sha256':sha(b'dll bytes'),'files':{'A.cs':self.source}}}};(self.root/'evidence/result.json').write_text(json.dumps(row),encoding='utf8')
  self.spec={'task_id':'task','status':'pass','source_paths':['work/A.cs'],'result_path':'evidence/result.json','log_path':'evidence/unity.log','dll_path':'evidence/test.dll'}
 def tearDown(self):self.d.cleanup()
 def take(self):return capture(self.root,'snapshots/rev1.json',task_path='task.json',evidence=self.spec)
 def test_checked_snapshot_roundtrip(self):self.take();self.assertEqual(restore(self.root,'snapshots/rev1.json')['sources']['work/A.cs'],self.source)
 def test_archived_code_not_returned_as_current(self):
  self.take();state=restore(self.root,'snapshots/rev1.json');self.assertNotIn('files',state['task']);self.assertEqual(state['sources']['work/A.cs'],self.source);self.assertEqual(state['original_record'],'task.json')
 def test_source_drift_fails_closed(self):self.take();(self.root/'work/A.cs').write_text('changed');self.assertRaises(StateError,restore,self.root,'snapshots/rev1.json')
 def test_missing_source_fails_closed(self):self.take();(self.root/'work/A.cs').unlink();self.assertRaises(StateError,restore,self.root,'snapshots/rev1.json')
 def test_modified_test_evidence_fails_closed(self):self.take();(self.root/'evidence/unity.log').write_text('R22_PASS task\nchanged');self.assertRaises(StateError,restore,self.root,'snapshots/rev1.json')
 def test_invalid_status_or_log_not_accepted(self):
  self.spec['status']='test_fail';self.assertRaises(StateError,self.take)
  self.spec['status']='pass';(self.root/'evidence/unity.log').write_text('no marker');self.assertRaises(StateError,self.take)
 def test_source_must_match_tested_result(self):
  (self.root/'work/A.cs').write_text('different');self.assertRaises(StateError,self.take)
 def test_dll_must_match_reviewed_hash(self):
  (self.root/'evidence/test.dll').write_bytes(b'other');self.assertRaises(StateError,self.take)
 def test_escape_and_inventory_rejected(self):
  self.spec['source_paths']=['../outside.cs'];self.assertRaises(StateError,self.take)
 def test_overwrite_forbidden(self):self.take();self.assertRaises(StateError,self.take)
 def test_new_revision_links_parent_without_rewriting(self):
  self.take();capture(self.root,'snapshots/rev2.json',task_path='task.json',evidence=self.spec,parent='snapshots/rev1.json');self.assertEqual(restore(self.root,'snapshots/rev2.json')['status'],'pass');(self.root/'snapshots/rev1.json').write_text('{}');self.assertRaises(StateError,restore,self.root,'snapshots/rev2.json')
if __name__=='__main__':unittest.main()

