// Local browser QA only. Never deploy this directory or commit the generated pages.
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const [pages,dir]=process.argv.slice(2)
const names=readdirSync(pages).filter(n=>/^\d{4}-\d\d-\d\d\.html$/.test(n)).sort()
assert(names.length>=3)
mkdirSync(dir,{mode:0o700})
mkdirSync(join(dir,'public'))
mkdirSync(join(dir,'.openai'))
writeFileSync(join(dir,'.openai/hosting.json'),JSON.stringify({static:{directory:'public'}}))
for(const file of names)writeFileSync(join(dir,'public',file),readFileSync(join(pages,file)),{mode:0o600})
const page=readFileSync(new URL('harness.html',import.meta.url),'utf8')
writeFileSync(join(dir,'public/index.html'),page.replace('/*DATES*/[]',JSON.stringify(names)))
