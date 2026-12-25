"""One frozen NVDA lab run. Parent forwards the request only on DISPATCH."""
import json
import sys
import time
from pathlib import Path
from datetime import datetime, timezone
from governance.cost.ledger import Ledger

RUN = 'gov34eb3a'


def invoke(folder, key, request):
    if request['run'] != RUN or request['action'] not in ('read','step'):
        raise ValueError('wrong scope')
    if request['action'] == 'step':
        choice = json.loads(request['choice_json'])
        if choice.get('name') not in ('calc','returns_risk',None):
            raise ValueError('unapproved tool')
    ledger = Ledger(folder/'budget.db', RUN, data_limit=0, request_limit=10)

    def exchange():
        response = folder/(key+'.reply')
        if response.exists():
            raise ValueError('stale reply')
        start = time.monotonic()
        print('DISPATCH', flush=True)
        while not response.exists():
            if time.monotonic() - start > 120:
                raise TimeoutError()
            time.sleep(.05)
        view = json.loads(response.read_text())
        if view.get('run') != RUN or view['revision'] != len(view['history']):
            raise ValueError('invalid view')
        return dict(view=view, elapsed_ms=round((time.monotonic()-start)*1000),
                    observed_at=datetime.now(timezone.utc).isoformat().replace('+00:00','Z')), 0, 0

    receipt = ledger.execute(key, request, 0, exchange)
    return receipt, ledger.usage()


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    key = sys.argv[2]
    if not key.isalnum():
        raise ValueError('invalid key')
    receipt, usage = invoke(folder, key, json.loads((folder/(key+'.json')).read_text()))
    (folder/(key+'.receipt')).write_text(json.dumps(receipt))
    print(json.dumps(usage))
