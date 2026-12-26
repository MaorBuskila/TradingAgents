import DailyReview,{type DailyData} from './DailyReview'
type Item=DailyData['reports'][number]&{role:string,close:number,change:number,notices:{id:string,message:string}[]}
export type Snapshot={day:string,entries:Item[]}
type Market={expected:string,stocks:{day?:string|null,symbol:string,watched:boolean,blocked:string|null,priceCheck?:{state:string},series:{date:string,close:number}[]}[]}
export function visible(snapshot:Snapshot|null|undefined,data:Market|null){
  if(!snapshot||!data||data.expected!==snapshot.day)return []
  return snapshot.entries.filter(e=>{
    const stock=data.stocks.find(s=>s.symbol===e.symbol)
    if(e.day!==snapshot.day||stock?.blocked||stock?.priceCheck?.state==='conflict')return false
    const bar=stock?.series.at(-1)
    return !stock?.watched||(stock.day===e.day&&!!bar&&bar.date===e.day&&Math.abs(bar.close-e.close)<0.005)
  })
}
export function Preview({entries,section,symbol,open}:{entries:Item[],section:string,symbol?:string,open:(s:string)=>void}){
  const research=section==='research'
  const current=entries.find(e=>e.symbol===symbol)
  const list=section==='portfolio'?entries.filter(e=>e.role==='בתיק'):entries
  if(!list.length||!['home','morning','research','portfolio'].includes(section)||(research&&!current))return null
  return <section dir="rtl" data-dev-review="" style={{margin:'16px auto',maxWidth:1080,overflowWrap:'anywhere',padding:'16px 18px',background:'#f4faf8',color:'#172f31',border:'1px solid #b6d7cd',borderRadius:16}}>
    <strong>מחקר יומי · Dev · <bdi>{entries[0].day}</bdi></strong>
    <p>נתוני מחקר גולמיים. ההודעות מוצגות כאן בלבד.</p>
    <nav style={{display:'flex',height:'auto',gap:8,flexWrap:'wrap'}} aria-label="דוחות מחקר יומיים">
      {list.map(e=><button key={e.symbol} data-review={e.symbol} aria-pressed={research&&current===e}
        style={{cursor:'pointer',textAlign:'right',background:'#fff',color:'#153f37',border:'1px solid #c0d9d3',borderRadius:10,padding:10,flex:'1 1 145px'}}
        onClick={()=>open(e.symbol)}>
        <bdi>{e.symbol} {e.change>0?'+':''}{e.change.toFixed(2)}%</bdi> · {e.role}
        {e.notices.map(n=><small key={n.id} style={{display:'block'}}>{n.message}</small>)}
      </button>)}
    </nav>
    {research&&current&&<DailyReview daily={{day:current.day,reports:[current]}} symbol={current.symbol} marketDay={current.day}/>}
  </section>
}
