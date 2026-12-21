import unittest
from selection import Candidate,select,solve_with_fallback

class SelectionTests(unittest.TestCase):
    def test_only_verified_expert_replaces_base(self):
        for state in ('fail','unknown'):
            base=Candidate('base',state,'base')
            self.assertEqual(select(base,Candidate('expert','pass','expert')).name,'expert')
            for expert_state in ('fail','unknown'):
                self.assertEqual(select(base,Candidate('expert',expert_state,'expert')).name,'base')
        self.assertEqual(select(Candidate('base','pass','base'),Candidate('expert','pass','expert')).name,'base')

    def test_expert_invoked_only_when_needed(self):
        calls=[]
        def expert():calls.append('called');return 'expert'
        result=solve_with_fallback(lambda:'base',lambda _: 'pass',expert)
        self.assertEqual(result.name,'base');self.assertEqual(calls,[])
        result=solve_with_fallback(lambda:'base',lambda value:'pass' if value=='expert' else 'fail',expert)
        self.assertEqual(result.name,'expert');self.assertEqual(calls,['called'])

if __name__=='__main__':unittest.main()
