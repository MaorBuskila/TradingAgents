"""Offline envelope validation. No network, execution or persistence."""
import json
import sys
from datetime import datetime
from pathlib import Path
from jsonschema import Draft202012Validator, FormatChecker

root = Path(__file__).parent
schema = json.loads((root / 'schema.json').read_text())
Draft202012Validator.check_schema(schema)
validator = Draft202012Validator(schema, format_checker=FormatChecker())


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def utc(value):
    return datetime.fromisoformat(value.replace('Z', '+00:00'))


def validate(x, previous=None):
    json.dumps(x, allow_nan=False)
    validator.validate(x)
    cutoff = utc(x['as_of'])
    require(utc(x['price']['as_of']) <= cutoff, 'future price')
    ids = {e['id'] for e in x['evidence']}
    for key in ('evidence', 'routing'):
        require(len({i['id'] for i in x[key]}) == len(x[key]), 'duplicate '+key)
    for step in [x['decision'], *x['routing']]:
        require(ids.issuperset(step['evidence_ids']), 'unknown citation')
    for e in x['evidence']:
        published = utc(e['published_at'])
        require(e['period_end'] <= published.date().isoformat(), 'period after publication')
        require(published <= utc(e['retrieved_at']) <= cutoff, 'evidence outside window')
        if e['freshness'] != 'fresh':
            require(x['decision']['limitations'], 'missing freshness warning')
    require(x['usage']['ai_credits'] in (0, None), 'AI spend outside approved scope')
    if previous is None:
        return 'snapshot'
    validate(previous)
    if x == previous:
        return 'duplicate'
    for k in ('input_id','decision_id','run_id','symbol','as_of','price'):
        require(x[k] == previous[k], 'changed '+k)
    old, new = previous['resume'], x['resume']
    require(new['revision'] == old['revision'] + 1, 'revision conflict')
    require(new['idempotency_key'] != old['idempotency_key'], 'operation conflict')
    require(previous['status'] != 'completed', 'terminal state')
    for k in ('evidence','routing'):
        require(x[k][:len(previous[k])] == previous[k], 'history changed')
    for k, value in previous['usage'].items():
        if value is not None:
            require(x['usage'][k] is not None and x['usage'][k] >= value, 'usage rollback')
    return 'advance'


if __name__ == '__main__':
    print(validate(*(json.loads(Path(p).read_text()) for p in sys.argv[1:])))
