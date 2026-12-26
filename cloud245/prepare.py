import json,hashlib
from pathlib import Path
root=Path(__file__).parent/'private'
read=lambda n:json.loads((root/n).read_text())
data=read('technical.json')
bars=read('bars.json')
sources=read('sources.json')
hold=read('holdings.json')
assert len(bars)==50 and all(a['day']<b['day'] for a,b in zip(bars,bars[1:]))
assert [(b['day'],b['close']) for b in bars[-2:]]==[(b['day'],b['close']) for b in data['bars']]
assert all(abs(sum(b['close'] for b in bars[-n:])/n-data['indicators'][f'close_{n}_sma'])<0.005 for n in (20,50))
assert hold['shares_q3']-hold['shares_q2']==hold['net_reported_shares']
sources['holdings']=dict(title='אחזקות מדווחות · SEC 13F',url=hold['sources'][0],date=hold['latest_filing_date'],note='מדגם נבחר של 26 מנהלים. שינוי בכמות המדווחת בין רבעונים אינו מעיד על זרימת כספים בזמן אמת.',**{k:v for k,v in hold.items() if k not in ('sources','changes','source')})
data.update(sources=sources,history50=bars,limitations=['50 independent daily rows, two raw SIP bars. Volumes differ. Unadjusted MA20 and MA50 reproduced. No independent check for the longer indicators.','One issuer announcement only. Holdings are delayed and subject to selection bias. No live order or valuation.'])
assert not {'gate','waitReasons','roles'}.intersection(data)
data['manifest']=hashlib.sha256(json.dumps(data,sort_keys=True).encode()).hexdigest()
(root/'input.json').write_text(json.dumps(data,ensure_ascii=False))
