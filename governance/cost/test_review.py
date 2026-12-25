"""Offline failure and restart checks for the GOV-009 cost ledger."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from governance.cost.ledger import Ledger


class LedgerReview(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = str(Path(directory.name) / "usage.db")
        self.payload = {"symbol": "NVDA", "query": {"days": 20}}

    def reopen(self, run="review"):
        return Ledger(self.path, run, data_limit=5, request_limit=3)

    def test_cached_result_is_bound_to_payload_across_restart(self):
        provider = Mock(return_value=({"count": 20}, 2, 0))
        self.reopen().execute("prices", self.payload, 2, provider)
        resumed = self.reopen()
        reordered = {"query": {"days": 20}, "symbol": "NVDA"}
        self.assertEqual(resumed.execute("prices", reordered, 2, provider), {"count": 20})
        with self.assertRaises(ValueError):
            resumed.execute("prices", dict(self.payload, query={"days": 21}), 2, provider)
        provider.assert_called_once_with()
        usage = resumed.usage()
        self.assertEqual((usage["data_credits"], usage["ai_credits"], usage["requests"]), (2, 0, 1))

    def test_lost_response_never_reissues_on_restart(self):
        provider = Mock(side_effect=TimeoutError("response lost after dispatch"))
        with self.assertRaises(ValueError):
            self.reopen().execute("prices", self.payload, 2, provider)
        usage = self.reopen().usage()
        self.assertTrue(usage["unknown"] and usage["quarantined"])
        self.assertEqual(usage["reserved_data"], 2)
        provider.side_effect = None
        provider.return_value = ({"count": 20}, 2, 0)
        with self.assertRaises(ValueError):
            self.reopen().execute("prices", self.payload, 2, provider)
        provider.assert_called_once_with()

    def test_invalid_meter_readings_never_become_successful_results(self):
        invalid = [None, -1, False, "0", float("nan"), float("inf"), 0.5]
        cases = [(d, 0) for d in invalid] + [(1, a) for a in invalid] + [(3, 0), (1, 1)]
        for index, (data, ai) in enumerate(cases):
            with self.subTest(data=data, ai=ai):
                run = f"meter{index}"
                provider = Mock(return_value=({"count": 20}, data, ai))
                for _ in range(2):
                    with self.assertRaises(ValueError):
                        self.reopen(run).execute("prices", self.payload, 2, provider)
                resumed = self.reopen(run)
                usage = resumed.usage()
                self.assertTrue(usage["quarantined"])
                self.assertEqual(usage["requests"], 1)
                if data == 3 or ai == 1:
                    self.assertEqual((usage["data_credits"], usage["ai_credits"]), (data, ai))
                else:
                    self.assertTrue(usage["unknown"])
                with self.assertRaises(ValueError):
                    resumed.execute("different", self.payload, 1, provider)
                provider.assert_called_once_with()

    def test_reservation_must_fit_remaining_budget_before_dispatch(self):
        provider = Mock(return_value=({"ok": True}, 4, 0))
        self.reopen().execute("history", self.payload, 4, provider)
        for limit in (2, -1, True, "1", float("nan"), float("inf")):
            with self.subTest(limit=limit), self.assertRaises(ValueError):
                self.reopen().execute("latest", self.payload, limit, provider)
        provider.assert_called_once_with()

    def test_request_limit_applies_even_with_zero_actual_credits(self):
        provider = Mock(return_value=({"ok": True}, 0, 0))
        for key in ("one", "two", "three"):
            self.reopen().execute(key, self.payload, 1, provider)
        with self.assertRaises(ValueError):
            self.reopen().execute("four", self.payload, 1, provider)
        self.assertEqual(provider.call_count, 3)
        self.assertEqual(self.reopen().usage()["requests"], 3)
