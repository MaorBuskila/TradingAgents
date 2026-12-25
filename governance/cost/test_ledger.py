"""Run from repository root using python -m unittest governance.cost.test_ledger."""
import multiprocessing
import os
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from governance.cost.ledger import Ledger


def _crash(path):
    Ledger(path, "one", 5, 3).execute("a", {}, 4, lambda: os._exit(8))


class BudgetTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "budget.sqlite"
        self.l = self.reopen()

    def reopen(self):
        return Ledger(self.path, "one", 5, 3)

    def test_cache_after_reopen_and_conflicts(self):
        calls = []

        def adapter():
            calls.append(1)
            return {"x": [1]}, 2, 0

        result = self.l.execute("k", {"a": 1, "b": 2}, 5, adapter)
        result["x"].append(2)
        again = self.reopen()
        self.assertEqual(again.execute("k", {"b": 2, "a": 1}, 5, adapter), {"x": [1]})
        with self.assertRaises(ValueError):
            again.execute("k", {"a": 1, "b": 2}, 3, adapter)
        with self.assertRaises(ValueError):
            again.execute("k", {"a": True, "b": 2}, 5, adapter)
        self.assertEqual(calls, [1])
        self.assertEqual(again.usage()["data_credits"], 2)

    def test_immutable_caps_and_run_isolation(self):
        for d, n in [(6, 3), (5, 4), (False, 3), (5, -1)]:
            with self.assertRaises(ValueError):
                Ledger(self.path, "one", d, n)
        self.l.execute("a", {}, 5, lambda: (None, 5, 0))
        with self.assertRaisesRegex(ValueError, "budget"):
            self.l.execute("b", {}, 1, lambda: (None, 0, 0))
        other = Ledger(self.path, "two", 0, 1)
        self.assertEqual(other.execute("a", {}, 0, lambda: (7, 0, 0)), 7)
        with self.assertRaisesRegex(ValueError, "budget"):
            other.execute("b", {}, 0, lambda: (None, 0, 0))
        self.assertEqual(self.l.usage()["requests"], 1)

    def test_inflight_blocks_duplicate_and_unrelated_calls(self):
        entered, release = threading.Event(), threading.Event()
        calls = []

        def adapter():
            calls.append(1)
            entered.set()
            if not release.wait(10):
                raise TimeoutError
            return "ok", 2, 0

        with ThreadPoolExecutor(2) as pool:
            f = pool.submit(self.l.execute, "a", {}, 4, adapter)
            try:
                self.assertTrue(entered.wait(5))
                second = self.reopen()
                self.assertEqual(second.usage()["reserved_data"], 4)
                for key in ["a", "b"]:
                    with self.assertRaisesRegex(ValueError, "pending"):
                        second.execute(key, {}, 4, adapter)
            finally:
                release.set()
            self.assertEqual(f.result(), "ok")
        self.assertEqual(second.execute("a", {}, 4, adapter), "ok")
        self.assertEqual(calls, [1])
        second.execute("b", {}, 3, lambda: (None, 3, 0))
        self.assertEqual(second.usage()["data_credits"], 5)

    def test_concurrent_full_budget(self):
        barrier = threading.Barrier(8)
        calls = []

        def task(n):
            ledger = self.reopen()
            barrier.wait(10)
            try:
                ledger.execute(str(n), {}, 5, lambda: (calls.append(n), 5, 0))
                return 1
            except ValueError:
                return 0

        with ThreadPoolExecutor(8) as pool:
            self.assertEqual(sum(pool.map(task, range(8))), 1)
        self.assertEqual(len(calls), 1)
        self.assertEqual(self.l.usage()["requests"], 1)

    def test_process_death_retains_reservation(self):
        child = multiprocessing.get_context("spawn").Process(target=_crash, args=(self.path,))
        child.start()
        child.join(10)
        if child.is_alive():
            child.kill()
            child.join()
        self.assertEqual(child.exitcode, 8)
        restored = self.reopen()
        self.assertTrue(restored.usage()["pending"])
        self.assertTrue(restored.usage()["unknown"])
        for key in ("a", "b"):
            with self.assertRaisesRegex(ValueError, "pending"):
                restored.execute(key, {}, 4, lambda: (None, 0, 0))

    def test_overrun_records_actual_and_blocks_new_keys(self):
        with self.assertRaisesRegex(ValueError, "quarantined"):
            self.l.execute("a", {}, 2, lambda: (None, 7, 1))
        again = self.reopen()
        self.assertEqual(again.usage()["data_credits"], 7)
        self.assertEqual(again.usage()["ai_credits"], 1)
        with self.assertRaisesRegex(ValueError, "quarantined"):
            again.execute("b", {}, 0, lambda: (None, 0, 0))

    def test_unserializable_result_or_exception_never_retried(self):
        for n, adapter in enumerate((lambda: (float("nan"), 1, 0), lambda: 1/0)):
            ledger = Ledger(self.path, str(n), 5, 3)
            with self.assertRaisesRegex(ValueError, "quarantined"):
                ledger.execute("a", {}, 3, adapter)
            with self.assertRaisesRegex(ValueError, "quarantined"):
                ledger.execute("a", {}, 3, adapter)
            self.assertEqual(ledger.usage()["requests"], 1)
            self.assertEqual(ledger.usage()["unknown"], bool(n))


if __name__ == "__main__":
    unittest.main()
