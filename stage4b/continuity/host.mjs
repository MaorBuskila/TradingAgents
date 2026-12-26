import {session} from './session.mjs'
import {readFileSync,readdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
const [panel,dir,day]=process.argv.slice(2)
const read=p=>JSON.parse(readFileSync(p))
const rows=readdirSync(panel).filter(f=>/^[A-Z]+\.json$/.test(f)).sort().map(f=>read(join(panel,f)))
const source=read(join(dir,day+'.json'))
const path=join(dir,day+'.choices.json')
const choices=existsSync(path)?read(path):{}
const result=await session({dir,rows,source,choose:({symbol,revision})=>choices[symbol]?.[revision]??null})
console.log(JSON.stringify(result))
