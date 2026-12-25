"""Regression for one historical recording only. It does not prescribe routing."""
import json
from pathlib import Path
import re
import unittest

record = Path(__file__).resolve().parents[2] / 'cloud243/result.json'


class RecordedResearch(unittest.TestCase):
    def setUp(self):
        self.run_data = json.loads(record.read_text())['readback']
        self.source = self.run_data['input']
        self.steps = self.run_data['history']
        self.bars = self.source['bars']

    def test_snapshot_lineage(self):
        self.assertEqual(self.run_data['run'], 'auto243a')
        self.assertEqual(self.run_data['status'], 'completed')
        self.assertEqual(self.run_data['turns'], len(self.steps))
        self.assertEqual(self.source['basis'], 'raw')
        self.assertEqual(self.source['gate'], 'Wait')
        self.assertFalse(self.source['quality']['independentConfirmation'])
        self.assertEqual(self.source['indicatorHistoryCount'], 500)
        self.assertEqual([r['day'] for r in self.bars], ['2026-12-23','2026-12-24'])
        series = self.steps[0]['choice']['args']['series'][0]
        self.assertEqual(series['dates'], [r['day'] for r in self.bars])
        self.assertEqual(series['values'], [r['close'] for r in self.bars])
        change = 100 * (series['values'][1] / series['values'][0] - 1)
        self.assertIn(f'whole series {change:+.2f}%', self.steps[0]['answer'])
        self.assertIn('not computed', self.steps[0]['answer'])

    def test_calc_provenance(self):
        first, last = self.bars
        inputs = [(self.source['indicators'][f'close_{n}_sma'], last['close'])
                  for n in (20, 50)] + [(first['volume'], last['volume'])]
        for step, (a, b) in zip(self.steps[1:-1], inputs, strict=True):
            self.assertEqual(step['choice']['args']['values'], {'a': a, 'b': b})
            value = float(step['answer'].split('value: ')[-1])
            self.assertAlmostEqual(value, (b - a) / a * 100, places=10)

    def test_evidence_coverage(self):
        ids = [re.match(r'^\[(e\d+)\]', item['answer'])[1] for item in self.steps[:-1]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(len(ids), self.run_data['evidence'])
        self.assertEqual(set(ids), set(re.findall(r'\[(e\d+)\]', self.steps[-1]['answer'])))
        self.assertIn('Wait', self.steps[-1]['answer'])
