import unittest
from experience import add, connect, search, set_status

class ExperienceTests(unittest.TestCase):
    def setUp(self):
        self.db=connect(':memory:')
        self.record=dict(id='x',domain='Unity',engine_version='6000.5',project_hash='project-A',
                         task_id='A',split='development',problem='handle negative damage',
                         guidance='check negative damage',evidence='local test log reference')
        add(self.db,self.record)
        self.q=dict(domain='Unity',engine_version='6000.5',project_hash='project-B',task_id='B',query='negative damage')
    def tearDown(self): self.db.close()
    def test_candidates_and_revoked_never_retrieved(self):
        self.assertEqual(search(self.db,**self.q),[])
        set_status(self.db,'x','approved');self.assertEqual(len(search(self.db,**self.q)),1)
        set_status(self.db,'x','revoked');self.assertEqual(search(self.db,**self.q),[])
    def test_version_domain_and_eval_identity_excluded(self):
        set_status(self.db,'x','approved')
        for field,value in [('engine_version','different'),('domain','Web'),('project_hash','project-A'),('task_id','A')]:
            q=dict(self.q);q[field]=value;self.assertEqual(search(self.db,**q),[])
    def test_unmatched_and_invalid_context(self):
        set_status(self.db,'x','approved')
        q=dict(self.q);q['query']='unrelated';self.assertEqual(search(self.db,**q),[])
        q['task_id']='';self.assertRaises(ValueError,search,self.db,**q)
    def test_holdout_insert_and_caller_approval_rejected(self):
        r=dict(self.record,id='y',split='holdout');self.assertRaises(ValueError,add,self.db,r)
        r=dict(self.record,id='y',status='approved');self.assertRaises(ValueError,add,self.db,r)
    def test_parameterized_query_and_duplicate(self):
        set_status(self.db,'x','approved');q=dict(self.q,domain="Unity' OR 1=1 --")
        self.assertEqual(search(self.db,**q),[])
        self.assertRaises(Exception,add,self.db,self.record)

if __name__=='__main__': unittest.main()
