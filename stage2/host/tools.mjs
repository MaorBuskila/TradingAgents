export const check = (ok, message) => { if (!ok) throw Error(message) }
export const validDay = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d
export const text = (s, max = 800) => typeof s === 'string' && s.trim() && s.length <= max

export function catalog({bars,filing:f,source,day}) {
  const c = bars.map(b=>b.close)
  const price = {source,day,unit:'USD'}
  const sec = {source:f.url,day:f.filed,period:f.period,unit:f.unit}
  const fact = f.metric+' ('+f.period+')'
  const tools = {
    close: {...price,label:'Close',expression:'last(c)',values:{c}},
    return: {...price,label:'Price change since '+bars[0].day,unit:'%',
      expression:'pct_change(first(c),last(c))',values:{c}},
    filing: {...sec,label:fact,expression:'current',values:{current:f.value}}
  }
  if (c.length>=3) tools.risk = {...price,label:'Sample volatility of '+(c.length-1)+' daily price changes',
    unit:'%',expression:'stdev(changes)',values:{changes:c.slice(1).map((n,i)=>(n/c[i]-1)*100)}}
  if (c.length>=20) tools.ma20 = {...price,label:'20-session SMA',expression:'mean(c)',values:{c:c.slice(-20)}}
  if (f.priorYearValue>0) tools.yoy = {...sec,label:fact+' YoY',unit:'%',expression:'pct_change(prior,current)',
    values:{prior:f.priorYearValue,current:f.value}}
  return tools
}

export function cited(summary,evidence) {
  check(text(summary,4000), 'empty summary')
  const citations = [...summary.matchAll(/\[([^\]]+)\]/g)].map(m=>m[1])
  check(citations.every(id=>evidence.some(e=>e.id===id)) && evidence.every(e=>citations.includes(e.id)),
    'missing or unknown citations')
  return summary
}

