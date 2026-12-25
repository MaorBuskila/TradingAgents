import json
import csv
from breadth import ROOT, data, classify, ranks, audit

SYMBOL = {'30303M102':'META','67066G104':'NVDA','458140100':'INTC','02079K305':'GOOGL · A',
          '02079K107':'GOOG · C','594918104':'MSFT','833445109':'SNOW','007903107':'AMD',
          '023135106':'AMZN','79466L302':'CRM','874039100':'TSM','595112103':'MU',
          '81141R100':'SE','21873S108':'CRWV','15101Q207':'CLS','88160R101':'TSLA'}


def export(target):
    m,f,g,x,rows=data()
    clean=classify(rows)
    sets=ranks(clean)
    sets.append(sorted([r for r in rows if r['reason'] and r['new']>=2],key=lambda r:-r['new']))
    for r in rows:
        r['label']=SYMBOL.get(r['code'],'')
    with (ROOT/'review.tsv').open('w') as fp:
        w=csv.writer(fp,delimiter='\t',lineterminator='\n')
        w.writerow(['accession','period','cik','reasons','scope'])
        for r in f:
            if audit(r):
                w.writerow([r['accession'],r['period'],r['cik'],audit(r),
                            'omit_pair' if r['period']>='2026-06-30' else 'historical_hold'])
    with (ROOT/'breadth.tsv').open('w') as fp:
        cols=['code','name','up','down','new','exits','net','status']
        w=csv.writer(fp,delimiter='\t',lineterminator='\n')
        w.writerow(cols)
        for r in sorted(rows,key=lambda t:(-t['net'],t['code'])):
            w.writerow([r[k] for k in cols[:-1]]+[r['reason'] or 'eligible'])
    with (ROOT/'SM-005.md').open('w') as fp:
        print('# Q3 2026 | Reported share changes\n\n26 of 30 managers · through 25 Dec 2026. '
              'See [method](method.md), [all candidates](breadth.tsv) and [review](review.tsv). '
              'Increases include entries. Decreases include exits. Net counts managers, not dollars.', file=fp)
        for title,group in zip(['Top increases','Top decreases','Shared entries','Newly listed in Q3 · excluded'],sets):
            print('\n## '+title+'\n\n|Security|CUSIP|Up|Down|Net|New|Exit|\n|---|---|---:|---:|---:|---:|---:|',file=fp)
            for r in group:
                print('|{name} {label}|{code}|{up}|{down}|{net:+}|{new}|{exits}|'.format(**r),file=fp)
    payload=[m,g,rows,[[r['code'] for r in group] for group in sets]]
    html=(ROOT/'report.html.in').read_text().replace('DATA_HERE',json.dumps(payload,separators=(',',':')).replace('<',r'\u003c'))
    target.write_text(html)


if __name__=='__main__':
    import sys
    from pathlib import Path
    export(Path(sys.argv[1]))
