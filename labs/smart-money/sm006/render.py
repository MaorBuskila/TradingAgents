"""Build self-contained Hebrew HTML report from frozen aggregates."""
import json,csv,sys
from pathlib import Path
base=Path(__file__).resolve().parent
def records(key):
    with (base/(key+'.tsv')).open() as fp:
        return list(csv.DictReader(fp,delimiter='\t'))
doc=(base/'template.html').read_text()
data={k:records(k) for k in ['strategies','managers','nav','horizons','intervals']}
Path(sys.argv[1]).write_text(doc.replace('PAYLOAD',json.dumps(data,separators=(',',':')).replace('<',r'\u003c')))
