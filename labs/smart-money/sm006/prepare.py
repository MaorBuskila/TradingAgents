from signals import *
from universe import active
import hashlib
folder=Path(sys.argv[1])
with (ROOT/'lists.tsv').open('w') as out:
    codes=set(candidates())
    for q in Q:
        base=folder/(q[:4]+'q'+str(int(q[5:7])//3))
        listed=active(base.with_suffix('.txt'))
        print(q,hashlib.sha256(base.with_suffix('.pdf').read_bytes()).hexdigest(),
              ','.join(sorted(codes-listed)),sep='\t',file=out)
