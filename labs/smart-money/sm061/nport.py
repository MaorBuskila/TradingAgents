from zipfile import ZipFile
from collections import Counter,defaultdict
import sys,re
z=ZipFile(sys.argv[1])
m={}
for l in z.open('FUND_REPORTED_HOLDING.tsv'):
 a=l.split(b'\t',10)
 if len(a)>10 and len(a[5])==9 and a[5]!=b'000000000' and a[7]==b'NS' and a[9]==b'USD':m[a[1]]=a[5].upper()
print(len(m),len(set(m.values())),flush=True)
c=defaultdict(Counter)
for l in z.open('IDENTIFIERS.tsv'):
 a=l.split(b'\t')
 if a[0] not in m:continue
 t=a[3].strip().upper().replace(b'/',b'-').replace(b'.',b'-')
 if re.fullmatch(rb'[A-Z]{1,6}(-[A-Z])?',t):c[m[a[0]]][t]+=1
with open(sys.argv[1]+'.tsv','w') as f:
 for k,v in sorted(c.items()):
  t,n=v.most_common(1)[0]
  print(k.decode("ascii","ignore"),t.decode(),n,sum(v.values()),sep='\t',file=f)
print(len(c),flush=True)
