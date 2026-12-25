"""Check receipts, project a complete lab run and verify journal readback."""
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from governance.bridge.adapter import import_view
from governance.bridge.relay import RUN
from governance.contract.validate import require
from governance.cost.ledger import Ledger

KEYS = 'initial risk stale restore calc finish readback'.split()


def collect(folder):
    ledger = Ledger(folder / 'budget.db', RUN, 0, 10)
    totals = ledger.usage()
    require(not any(totals[k] for k in ('unknown','pending','quarantined','ai_credits','data_credits')),
            'unsettled ledger')
    require(totals['requests'] == len(KEYS), 'unexpected dispatch count')
    receipts = [json.loads((folder/(key+'.receipt')).read_text()) for key in KEYS]
    views = [r['view'] for r in receipts]
    final = views[-1]
    require(views[-2] == final and final['status'] == 'completed', 'readback mismatch')
    require(views[2].get('rejected') is True and views[1] == views[3], 'stale write or resume error')
    trace = []
    for key, receipt, view, revision in zip(KEYS, receipts, views, (0,1,1,1,2,3,3), strict=True):
        require(view['run'] == RUN and view['input'] == final['input'], 'input drift')
        require(view['revision'] == revision and view['history'] == final['history'][:revision],
                'history drift')
        trace.append(dict(key=key, revision=revision, rejected=view.get('rejected',False),
                          elapsed_ms=receipt['elapsed_ms'], observed_at=receipt['observed_at']))
    usage = {k: totals[k] for k in ('requests','data_credits','ai_credits')}
    usage['elapsed_ms'] = sum(r['elapsed_ms'] for r in receipts)
    return dict(view=final, observed_at=trace[-1]['observed_at'], usage=usage, trace=trace)


def verify(capture):
    view, trace, usage = capture['view'], capture['trace'], capture['usage']
    require(view['run']==RUN and view['status']=='completed' and view['revision']==3, 'wrong capture')
    require([x['key'] for x in trace]==KEYS and usage['requests']==len(trace), 'request drift')
    require([x['revision'] for x in trace]==[0,1,1,1,2,3,3], 'revision drift')
    require([x['key'] for x in trace if x['rejected']]==['stale'], 'stale write accepted')
    require(trace[-1]['observed_at']==capture['observed_at'], 'time mismatch')
    require(sum(x['elapsed_ms'] for x in trace)==usage['elapsed_ms'], 'duration mismatch')
    require(usage['data_credits']==usage['ai_credits']==0, 'unexpected cost')
    bars = view['input']['bars']
    risk, calc, final = view['history']
    series = risk['choice']['args']['series'][0]
    require(series['values']==[b['close'] for b in bars] and
            series['dates']==[b['day'] for b in bars], 'series mismatch')
    pct = 100*(bars[-1]['close']/bars[0]['close']-1)
    require(f'{pct:+.2f}%' in risk['answer'] and f'{pct:.2f}%' in final['answer'], 'return mismatch')
    avg = view['input']['indicators']['close_50_sma']
    gap = 100*(bars[-1]['close']/avg-1)
    require(calc['choice']['args']['values']=={'a':avg,'b':bars[-1]['close']} and
            abs(float(calc['answer'].split('value: ')[-1])-gap)<1e-9 and
            f'{abs(gap):.2f}% below' in final['answer'] and gap<0, 'distance mismatch')
    with TemporaryDirectory() as tmp:
        args = [tmp, capture['view'], capture['observed_at'], capture['usage']]
        item, inserted, ui = import_view(*args)
        again, duplicate_inserted, replay = import_view(*args)
        require(inserted and not duplicate_inserted and item == again and ui == replay,
                'journal not idempotent')
        require(ui['decision'] == item['decision'] and ui['trading_approved'] is False,
                'decision mismatch')
        return item


if __name__ == '__main__':
    path = Path(__file__).with_name('capture.json')
    capture = collect(Path(sys.argv[1])) if len(sys.argv)>1 else json.loads(path.read_text())
    item = verify(capture)
    if len(sys.argv)>1:
        with path.open('x') as f:
            json.dump(capture, f, indent=2, ensure_ascii=False)
            f.write('\n')
    print(item['decision_id'],item['status'],item['usage'],item['decision']['evidence_ids'])
