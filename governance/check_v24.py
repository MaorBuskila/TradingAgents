"""Review added lines only. Run against a proposed Git diff or pipe a unified diff."""
import re, subprocess, sys
RULE = re.compile(r"""(?ix)
 advance_v2317_brief|v22[._]3[._]15|v22315|(?:12|13)[_ -]?(?:distinct\s+)?(?:chatgpt\s+)?(?:sub)?agents?\b|
 (?:12|13)\s*(?:סוכני|סוכנים|תפקידים|דוחות)|
 (?:agents?|roles?|reports?|delegates?)(?:\.length|_count|\))?\s*(?:[=:!<>]{1,3}|is)\s*(?:12|13)\b|
 (?:from|require|import)\s*\(?\s*['"][^'"]*(?:v22|v23|alpaca/agents|morning14/daily17)
""")
def scan(diff):
    path=''
    for line in diff.splitlines():
        if line.startswith('+++ '):
            path=line[4:].removeprefix('b/')
        elif line.startswith('+') and path and path not in ('governance/check_v24.py','governance/test_guard.py','governance/migration.md') and not path.startswith('archive/'):
            m=RULE.search(line[1:])
            if m:
                yield path, m.group()
if __name__=='__main__':
    args=sys.argv[1:]
    if args==['--stdin']:
        diff=sys.stdin.read()
    elif len(args)==2 and not any(x.startswith('-') for x in args):
        diff=subprocess.check_output(['git','diff','--no-ext-diff','--no-textconv','--unified=0',*args,'--'],text=True)
    else:
        sys.exit('usage: check_v24.py BASE HEAD | --stdin')
    hits=list(scan(diff))
    for path,reason in hits:
        print('Review',path,reason)
    sys.exit(int(bool(hits)))
