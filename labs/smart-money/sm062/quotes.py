"""Free Yahoo chart endpoint, frozen inclusive US session range."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote
import subprocess,json,sys,time

def get(task):
    folder,t=task
    dest=folder/(t+'.json')
    if dest.exists():
        return
    url='https://query1.finance.yahoo.com/v8/finance/chart/'+quote(t,safe='')+'?period1=1325376000&period2=1798243200&interval=1d&events=div%2Csplits'
    try:
        raw=subprocess.check_output(['curl','-fsSL','--max-time','35','-A','Mozilla/5.0',url])
        item=json.loads(raw)['chart']['result'][0]
        if item['meta']['currency']!='USD' or item['meta']['symbol'].upper()!=t:
            raise ValueError(t)
        dest.write_bytes(raw)
    except Exception as exc:
        print(t,str(exc)[:50],flush=True)
    time.sleep(.25)

if __name__=='__main__':
    folder=Path(sys.argv[1])
    folder.mkdir(exist_ok=True)
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(get,[(folder,t) for t in sorted(set(sys.stdin.read().split()))]))
