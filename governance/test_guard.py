from check_v24 import scan
import unittest
class Guard(unittest.TestCase):
    def test_detect(self):
        for s in ('13 agents','12 distinct ChatGPT subagents','roles.length !== 12','12 סוכנים','advance_v2317_brief()', 'import x from "../alpaca/agents.js"', 'v22.3.15'):
            with self.subTest(case=s):
                self.assertTrue(list(scan('+++ b/engine.ts\n+'+s)))
    def test_allow(self):
        for s in ('+++ b/governance/migration.md\n+v22.3.15 paused','+++ b/engine.ts\n+delegate(context)', '+++ b/data.ts\n+collect_v2312_session()', '+++ b/view.ts\n-advance_v2317_brief()', '+++ b/archive/a.md\n+12 agents'):
            with self.subTest(case=s):
                self.assertFalse(list(scan(s)))
if __name__=='__main__': unittest.main()
