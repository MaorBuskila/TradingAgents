import json
import sqlite3
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from governance.e2e.harness import deliver, read_ui, run


class OfflineFlow(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.calls = []

    def snapshots(self):
        with closing(sqlite3.connect(self.root / "journal.sqlite")) as db:
            return [json.loads(row[0]) for row in db.execute(
                "SELECT body FROM snapshots ORDER BY revision")]

    def test_simple_and_exact_readback(self):
        report = run(self.root, "simple", self.calls)
        self.assertEqual(self.calls, ["daily_close"])
        self.assertEqual([s["kind"] for s in report["routing"]], ["tool"])
        self.assertFalse(report["trading_approved"])
        self.assertEqual(report["usage"]["ai_credits"], 0)
        run(self.root, "complex", self.calls)
        self.assertEqual(read_ui(self.root, report["decision_id"]), report)
        self.assertIsNone(read_ui(self.root, "absent"))

    def test_resume_and_deduplicate(self):
        with self.assertRaises(InterruptedError):
            run(self.root, "complex", self.calls, interrupt=True)
        partial, = self.snapshots()
        self.assertEqual(partial["status"], "partial")
        report = run(self.root, "complex", self.calls)
        self.assertEqual(report["status"], "completed")
        self.assertEqual(report["decision"]["evidence_ids"], ["e1", "e2"])
        self.assertEqual(report["usage"]["requests"], 2)
        self.assertEqual(report["usage"]["data_credits"], 2)
        self.assertEqual(run(self.root, "complex", self.calls), report)
        self.assertEqual(self.calls, ["daily_close", "holdings_review"])
        first, last = self.snapshots()
        self.assertEqual(first, partial)
        self.assertFalse(deliver(self.root, last))
        with self.assertRaises(ValueError):
            deliver(self.root, first)
        self.assertEqual(self.snapshots(), [first, last])

    def test_quiet(self):
        self.assertIsNone(run(self.root, "quiet", self.calls))
        self.assertEqual(self.calls, [])
        self.assertEqual(list(self.root.iterdir()), [])

    def test_unusable_price(self):
        for case in ("missing", "nonfinal", "stale"):
            with self.subTest(case=case):
                report = run(self.root, case, self.calls)
                self.assertEqual(report["status"], "blocked")
                self.assertTrue(report["decision"]["limitations"])
                self.assertEqual(len(report["routing"]), 1)
                if case == "missing":
                    self.assertEqual(report["evidence"], [])
                    self.assertEqual(report["price"]["basis"], "unavailable")
                if case == "nonfinal":
                    self.assertFalse(report["price"]["final"])

    def test_later_amendment_excluded(self):
        report = run(self.root, "revised", self.calls)
        self.assertEqual([e["id"] for e in report["evidence"]], ["e1", "e2"])
        self.assertEqual(report["routing"][-1]["kind"], "delegate")
        self.assertNotIn("Later correction", json.dumps(report))
