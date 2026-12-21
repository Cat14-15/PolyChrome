import importlib.util,json,pathlib,tempfile,unittest
H=pathlib.Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('r23',H/'run.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)

class Scope(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(dir=H);self.folder=pathlib.Path(self.tmp.name)
  self.files={'Box.cs':'/* 🧩 */ public class Box { public int X {get;private set;} public Box(int x){X=x;} public int Read(){return X;} }'}
  self.analysis=m.analyze(self.files,self.folder)
  self.body=next(t for t in self.analysis['targets'] if 'Read()' in t['owner'])
  self.slot=next(t for t in self.analysis['targets'] if t['kind']=='private_members')
 def tearDown(self):self.tmp.cleanup()
 def apply(self,edits):return m.apply_edits(self.files,self.analysis,'{'+','.join(json.dumps(e['id'])+':'+json.dumps(e['code']) for e in edits)+'}',self.folder)
 def test_unicode_offsets_preserve_surrounding_source(self):
  result=self.apply([dict(id=self.body['id'],code='return X+1;')])
  self.assertEqual(result['Box.cs'],self.files['Box.cs'].replace('{return X;}','{\nreturn X+1;\n}'))
 def test_public_api_and_scope_escape_rejected(self):
  for e in [dict(id=self.slot['id'],code='public int Extra;'),dict(id=self.body['id'],code='public int Read(){return 0;}'),dict(id=self.body['id'],code='} public void Escape(){}')]:
   with self.assertRaises(ValueError):self.apply([e])
 def test_unknown_duplicate_and_noop_rejected(self):
  edit=dict(id=self.body['id'],code='return X+1;')
  for edits in [[dict(id='unknown',code='{}')],[edit,edit]]:
   with self.assertRaises(ValueError):self.apply(edits)
  changed=self.apply([edit]);analysis=m.analyze(changed,self.folder);target=next(t for t in analysis['targets'] if 'Read()' in t['owner'])
  with self.assertRaises(ValueError):m.apply_edits(changed,analysis,json.dumps({target['id']:'return X+1;'}),self.folder)
 def test_private_helpers_allowed(self):
  result=self.apply([dict(id=self.slot['id'],code='private int count; private void Inc(){count++;}')])
  self.assertIn('public int X {get;private set;}',result['Box.cs'])
 def test_unresolved_call_points_to_real_declarations(self):
  data=m.analyze({'A.cs':'public class A {public int Read(){return 1;}}','B.cs':'public class B {public int Go(A a){return a.Missing();}}'},self.folder)
  self.assertTrue(any('UNRESOLVED' in e and 'A.Read()' in e for e in data['edges']))
  self.assertTrue(any(d['target'] and d['code']=='CS1061' for d in data['diagnostics']))

if __name__=='__main__':unittest.main()
