import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from governance.bridge.adapter import import_view, project


class TestBridge(TestCase):
    def setUp(self):
        self.archive = json.loads((Path(__file__).parents[2] / "cloud243/result.json").read_text())
        self.view = self.archive["readback"]
        self.cutoff = "2026-12-25T19:00:00Z"  # hypothetical test retrieval
        self.usage = dict(requests=None, elapsed_ms=None, data_credits=None, ai_credits=None)

    def test_reimport(self):
        with TemporaryDirectory() as root:
            args = (root, self.view, self.cutoff, self.usage)
            first, added, ui = import_view(*args)
            self.assertTrue(added)
            self.assertEqual(import_view(*args), (first, False, ui))
            self.assertEqual(ui["status"], "partial")
            self.assertFalse(ui["trading_approved"])
            self.assertEqual(ui["decision"]["evidence_ids"], ["e1", "e2", "e3", "e4"])
            self.assertEqual(ui["evidence"][0]["published_at"], self.view["history"][0]["created"])
            self.assertEqual(ui["price"]["basis"], "unavailable")
            self.assertEqual(len(ui["routing"]), 4)

    def test_variable_history(self):
        item = project(self.archive["recovery"]["final"], self.cutoff, self.usage)
        self.assertEqual([s["name"] for s in item["routing"]], ["calc", "calc"])
        self.assertEqual(item["decision"]["evidence_ids"], ["e1", "e2"])

    def test_cutoff(self):
        with self.assertRaises(ValueError):
            project(self.view, "2026-12-25T10:00:00Z", self.usage)

    def test_dangling_citation(self):
        turn = self.view["history"][-1]
        turn["answer"] = turn["choice"]["text"] = "Unsupported [e99]"
        with self.assertRaisesRegex(ValueError, "unknown citation"):
            project(self.view, self.cutoff, self.usage)

    def test_untrusted_gate(self):
        self.view["input"]["gate"] = "Trade"
        with self.assertRaises(ValueError):
            project(self.view, self.cutoff, self.usage)

    def test_new_capture(self):
        from governance.bridge.verify import verify
        capture = json.loads(Path(__file__).with_name('capture.json').read_text())
        self.assertEqual(verify(capture)['decision']['evidence_ids'], ['e1', 'e2'])
        capture['trace'][2]['rejected'] = False
        with self.assertRaises(ValueError):
            verify(capture)

    def test_modified_inputs(self):
        from governance.bridge.verify import verify
        capture = json.loads(Path(__file__).with_name('capture.json').read_text())
        capture['view']['input']['bars'][0]['close'] += 1
        with self.assertRaises(ValueError):
            verify(capture)
