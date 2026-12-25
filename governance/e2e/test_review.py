"""Measure logical calls and compare interrupted and uninterrupted research."""
from tempfile import TemporaryDirectory
from unittest import TestCase
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import json
from governance.e2e.harness import FIXTURE, run, deliver, read_ui


class PairedRuns(TestCase):
    def test_same_decision_same_cost(self):
        with TemporaryDirectory() as clean, TemporaryDirectory() as interrupted:
            original, resumed = [], []
            expected = run(clean, 'complex', original)
            with self.assertRaises(InterruptedError):
                run(interrupted, 'complex', resumed, interrupt=True)
            actual = run(interrupted, 'complex', resumed)
            self.assertEqual(expected, actual)
            self.assertEqual(original, resumed)
            self.assertEqual(actual['usage']['requests'], len(resumed))
            self.assertEqual(actual['usage']['data_credits'], 2)
            self.assertEqual(actual['usage']['ai_credits'], 0)
            self.assertEqual(run(interrupted, 'complex', resumed), expected)
            self.assertEqual(original, resumed)

    def test_concurrent_delivery_one_winner(self):
        x = json.loads(FIXTURE.read_text())
        x['resume']['revision'] = 1
        y = deepcopy(x)
        y['decision']['summary'] = 'Conflicting summary'
        with TemporaryDirectory() as tmp:
            def write(item):
                try:
                    return deliver(tmp, item)
                except ValueError:
                    return False
            with ThreadPoolExecutor(max_workers=2) as threads:
                winners = list(threads.map(write, [x, y]))
            self.assertEqual(sum(winners), 1)
            winner = (x, y)[winners.index(True)]
            self.assertEqual(read_ui(tmp, x['decision_id'])['decision'], winner['decision'])
