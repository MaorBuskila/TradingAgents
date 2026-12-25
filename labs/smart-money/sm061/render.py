import csv,json,sys
from pathlib import Path
root=Path(__file__).resolve().parent
data={}
for k in ['results','ranks','daily','holdout']:
    with (root/(k+'.tsv')).open() as fp:
        data[k]=list(csv.DictReader(fp,delimiter='\t'))
for row in data['daily']:
    for key in list(row):
        if key!='Index' and not key.endswith(('_base','_risk')):
            del row[key]
Path(sys.argv[1]).write_text((root/'report.in').read_text().replace('PAYLOAD',json.dumps(data,separators=(',',':')).replace('<',r'\u003c')))
