// Apply to a clean private v9 source checkout, never to the public repository.
import {readFileSync,writeFileSync} from 'node:fs'
import {page} from '../../stage1/ui/page.mjs'
const [file,data,run]=process.argv.slice(2)
if(!/^lab5-[a-z0-9-]{3,48}$/.test(run))throw Error('unique batch ID required')
const source=readFileSync(file,'utf8')
const anchor='export{pDe as default};'
if(source.split(anchor).length!==2||!source.includes('async function U0(e,t,r){let i=structuredClone(e?.rows')||
   !source.includes('var Qs=zm.agents.map(e=>e.name)'))throw Error('review new bridge binding')
const modules=['../host/tools','../host/runner','../ui/render','../ui/lab','./service'].map(name=>
 readFileSync(new URL(name+'.mjs',import.meta.url),'utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'')).join('\n')
const inputs=JSON.parse(readFileSync(data,'utf8'))
const style=page.match(/<style>[\s\S]+?<\/style>/)[0]
const code='const stageTwoPrivate=(()=>{const page='+JSON.stringify(style)+';\n'+modules+
 '\nreturn lab(pDe,{advance:U0,specialists:Qs},'+JSON.stringify(inputs)+','+JSON.stringify(run)+')})();export default stageTwoPrivate;'
writeFileSync(file,source.replace(anchor,()=>code))
