from pathlib import Path
import sys,json,csv
root=Path(__file__).resolve().parent
data={k:list(csv.DictReader((root/(k+'.tsv')).read_text().splitlines(),delimiter='\t')) for k in ['nav','allocation','results']}
data['targets']=json.loads((root/'targets.json').read_text())
Path(sys.argv[1]).write_text((root/'report.in').read_text().replace('PAYLOAD',json.dumps(data,separators=(',',':')).replace('<',r'\u003c')))
