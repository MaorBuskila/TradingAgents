import unittest
from copy import deepcopy
from jsonschema import ValidationError
from validate import validate, root, json

sample = json.loads((root / 'example.json').read_text())


class Contract(unittest.TestCase):
    def test_valid(self):
        self.assertEqual(validate(sample), 'snapshot')
        self.assertEqual(validate(sample, sample), 'duplicate')
        empty = dict(sample, status='blocked', routing=[], evidence=[],
                     decision=dict(summary='Unavailable', limitations=['Missing input'], evidence_ids=[]),
                     usage=dict.fromkeys(sample['usage']))
        validate(empty)
        validate(dict(sample, routing=[]))

    def test_invalid(self):
        for path, value in [
            (['schema_version'],'v0'), (['trading_approved'],True),
            (['decision','evidence_ids'],['missing']), (['decision','limitations'],[]),
            (['routing',0,'evidence_ids'],['missing']), (['routing',1,'id'],'r1'),
            (['evidence',1,'id'],'e1'), (['price','basis'],'unavailable'),
            (['price','as_of'],'2027-01-01T00:00:00Z'),
            (['evidence',1,'retrieved_at'],'2027-01-01T00:00:00Z'),
            (['evidence',1,'published_at'],'2026-09-01T00:00:00Z'),
            (['usage','ai_credits'],1), (['usage','data_credits'],None),
            (['usage','requests'],-1)]:
            with self.subTest(path=path):
                x = deepcopy(sample)
                node = x
                for key in path[:-1]:
                    node = node[key]
                node[path[-1]] = value
                with self.assertRaises((ValueError, ValidationError)):
                    validate(x)

    def test_resume(self):
        old = dict(sample, status='partial', resume=dict(sample['resume'], revision=1,
                   idempotency_key='step1'))
        self.assertEqual(validate(sample, old), 'advance')
        for change in [dict(input_id='other'), dict(resume=old['resume']),
                       dict(resume=dict(sample['resume'], idempotency_key='step1')),
                       dict(usage=dict(sample['usage'], requests=0)), dict(routing=[])]:
            with self.assertRaises(ValueError):
                validate(dict(sample, **change), old)


if __name__ == '__main__':
    unittest.main()
