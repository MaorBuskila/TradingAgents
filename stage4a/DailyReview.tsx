type Entry = {
  symbol:string, day:string, summary:string, sources:string[],
  report:{limitations:string[], evidence:{id:string,label:string,value:string|number,source:string,unit:string}[],
          trace:{name:string,reason:string,agent?:string,task?:string}[]}
}
export type DailyData = {day:string,reports:Entry[]}
export default function DailyReview({daily,symbol,marketDay}:{
  daily?:DailyData,symbol:string,marketDay?:string
}){
  const item=daily?.day===marketDay && daily?.reports.find(r=>r.symbol===symbol && r.day===marketDay)
  if(!item)return <p role="status">אין דוח v24 תואם למניה וליום הגרף.</p>
  return <section className="st-review" dir="rtl">
    <h3>מחקר v24 · <bdi>{symbol}</bdi> · <bdi>{marketDay}</bdi></h3>
    <p>{item.summary}</p>
    <details><summary>ראיות, מקורות והחלטות המנוע</summary>
      {item.report.evidence.map(e=><p key={e.id}><bdi>[{e.id}] {e.label}</bdi> · {e.value} {e.unit} · {e.source}</p>)}
      {item.sources.filter(url=>url.startsWith('https://www.sec.gov/Archives/')).map(url=>
        <a key={url} href={url} target="_blank" rel="noreferrer">דיווח החברה ב־SEC</a>)}
      {item.report.trace.map((t,i)=><p key={i}>{t.name} {t.agent} {t.task} · {t.reason}</p>)}
    </details>
    <p>{item.report.limitations.join(' · ')}</p>
    <small>נתוני סגירה גולמיים שטרם אומתו · למחקר בלבד</small>
  </section>
}
