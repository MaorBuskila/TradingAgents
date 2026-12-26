import { createInterface } from 'node:readline/promises'
import { writeFileSync } from 'node:fs'
import { Queue } from './queue.mjs'
import { loadData } from './data.mjs'
import { research } from './engine.mjs'
import { render } from './ui/render.mjs'

const [prefix,mode='metrics',...args]=process.argv.slice(2)
if(!prefix||!['metrics','host','engine'].includes(mode))throw Error('provide an output prefix and metrics, host or engine')
const questions = {
  NVDA:'כיצד השתנה מחיר המניה לעומת הצמיחה השנתית בהכנסות הרבעוניות?',
  MSFT:'היכן מחיר הסגירה ביחס לממוצע של עשרים ימי מסחר?',
  SOFI:'מה ההכנסות נטו לפי GAAP ומה השינוי מול הרבעון המקביל?',
  TSLA:'מה שינוי המחיר ומה התנודתיות היומית בתקופה? האם ניתן לייחס זאת לחדשות?',
  XOM:'האם מכירות החברה ומחיר המניה נעו באותו כיוון ומה אפשר להסיק על הנפט?'
}
if(args.length && args.length!==2)throw Error('provide both ticker and question')
const tasks=args.length?[args]:Object.entries(questions)
const q=new Queue(prefix+'.'+mode+'.sqlite')
const rl=mode==='host'?createInterface({input:process.stdin,output:process.stdout}):null
const choose=rl?async({symbol,question,available,evidence,specialists})=>{
  console.log(JSON.stringify({symbol,question,available,specialists,last:evidence.at(-1)}))
  return JSON.parse(await rl.question('choice> '))
}:undefined
try {
  for(const [s,question] of tasks)q.add(mode+'-'+s,s,question)
  await q.drain(loadData,(input,question,resume)=>research(input,question,{choose:choose && resume(choose),upstream:mode!=='metrics'}),tasks.map(([s])=>mode+'-'+s))
  const reports=[]
  for(const [s] of tasks){
    const row=q.get(mode+'-'+s)
    if(row.state==='done')reports.push(JSON.parse(row.report))
    else {console.error(s,row.state,row.error);process.exitCode=1}
  }
  writeFileSync(prefix+'.json',JSON.stringify(reports,null,2))
  writeFileSync(prefix+'.html',render(reports))
  console.log('Published',reports.map(r=>[r.symbol,r.engine,r.evidence.length]))
}finally{rl?.close();q.close()}
