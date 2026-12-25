// A single, accession-scoped statement snapshot. Never use as an annual
// comparative series, a restatement history or a point-in-time price input.
// CIKs checked against https://www.sec.gov/files/company_tickers.json 2026-12-24.
const ids=Object.freeze({
  NVDA:1045810,AAPL:320193,MSFT:789019,AMZN:1018724,GOOGL:1652044,META:1326801,
  TSLA:1318605,AVGO:1730168,AMD:2488,INTC:50863,QCOM:804328,MU:723125,AMAT:6951,
  LRCX:707549,ADI:6281,TXN:97476,CSCO:858877,ORCL:1341439,CRM:1108524,IBM:51143,
  ADBE:796343,NFLX:1065280,COST:909832,WMT:104169,HD:354950,NKE:320187,
  MCD:63908,SBUX:829224,KO:21344,PEP:77476,PG:80424,JNJ:200406,PFE:78003,
  MRK:310158,ABBV:1551152,LLY:59478,UNH:731766,JPM:19617,BAC:70858,GS:886982,
  V:1403161,MA:1141391,XOM:2115436,CVX:93410,CAT:18230,GE:40545,BA:12927,
  DIS:1744489,CRH:849395,CTSH:1058290
})
const tags={
  revenue:['RevenueFromContractWithCustomerExcludingAssessedTax','Revenues','SalesRevenueNet'],
  netIncome:['NetIncomeLoss'],consolidatedProfit:['ProfitLoss'],assets:['Assets'],cash:['CashAndCashEquivalentsAtCarryingValue'],
  operatingCashFlow:['NetCashProvidedByUsedInOperatingActivities'],
  capex:['PaymentsToAcquirePropertyPlantAndEquipment'],eps:['EarningsPerShareDiluted'],
  netInterestIncome:['InterestIncomeExpenseNet']
}
const day=86400000
const valid=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
const instant=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s)&&valid(s.slice(0,10))&&Number.isFinite(Date.parse(s))
const days=(a,b)=>(Date.parse(b)-Date.parse(a))/day
const requireValid=(ok)=>{if(!ok)throw Error('invalid')}
const fmt=n=>String(n).padStart(10,'0')
const sec='https://data.sec.gov/'
const errors=new Set(['invalid','timeout','oversize','denied','throttled','unavailable','not_found','identity_mismatch','no_eligible_report'])
async function read(url,ua,fetchImpl,cap){
  const ctl=new AbortController()
  const timer=setTimeout(()=>ctl.abort(),18000)
  try{
    const r=await fetchImpl(url,{headers:{'User-Agent':ua,Accept:'application/json'},redirect:'manual',signal:ctl.signal})
    if(r.status!==200){
      await r.body?.cancel().catch(()=>{})
      throw Error(({403:'denied',401:'denied',429:'throttled',404:'not_found'})[r.status]||'unavailable')
    }
    const reader=r.body.getReader()
    try{
      if(Number(r.headers.get('content-length'))>cap)throw Error('oversize')
      const decoder=new TextDecoder('utf-8',{fatal:true})
      let length=0,body=''
      while(true){
        const part=await reader.read()
        if(part.done)break
        length+=part.value.byteLength
        if(length>cap)throw Error('oversize')
        body+=decoder.decode(part.value,{stream:true})
      }
      body+=decoder.decode()
      return JSON.parse(body)
    }finally{await reader.cancel().catch(()=>{})}
  }catch(e){
    throw Error(ctl.signal.aborted?'timeout':errors.has(e?.message)?e.message:e instanceof SyntaxError?'invalid':'unavailable')
  }finally{clearTimeout(timer)}
}
// Read current-report notices from the same issuer submissions document.
// Never infer the substance of an event from the form or item codes alone.
export function recent8K(raw,symbol,asOf){
  const r=raw?.filings?.recent
  if(!Object.hasOwn(ids,symbol)||fmt(raw?.cik)!==fmt(ids[symbol])||
    !Array.isArray(raw?.tickers)||!raw.tickers.includes(symbol)||!instant(asOf)||
    !Array.isArray(r?.form)||r.form.length>40000)return []
  const cutoff=Date.parse(asOf),out=new Map()
  for(const [i,form] of r.form.entries()){
    if(form!=='8-K'&&form!=='8-K/A')continue
    const accepted=r.acceptanceDateTime?.[i],filed=r.filingDate?.[i],accession=r.accessionNumber?.[i]
    if(!instant(accepted)||!valid(filed)||Date.parse(filed)>cutoff||
      typeof accession!=='string'||!/^\d{10}-\d{2}-\d{6}$/.test(accession)||out.has(accession))continue
    const ms=Date.parse(accepted)
    if(ms>cutoff||ms<cutoff-7*day||(symbol==='XOM'&&ms<Date.parse('2026-07-01')))continue
    const codes=typeof r.items?.[i]==='string'?r.items[i].slice(0,256):''
    const items=[...new Set(codes.split(/[,;\s]+/).filter(x=>/^\d\.\d\d$/.test(x)))].slice(0,10)
    const url='https://www.sec.gov/Archives/edgar/data/'+ids[symbol]+'/'+accession.replaceAll('-','')+'/'+accession+'-index.htm'
    const title=symbol+' SEC '+form+(items.length?' · '+items.join(', '):'')+' · '+accession
    out.set(accession,{symbol,source:'SEC',category:'8-K',form,accession,items,title,url,publishedAt:new Date(ms).toISOString(),filed})
  }
  return [...out.values()].sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)).slice(0,3)
}
function latest(raw,symbol,cik,cutoff){
  if(fmt(raw?.cik)!==cik||!Array.isArray(raw?.tickers)||!raw.tickers.includes(symbol))throw Error('identity_mismatch')
  const r=raw.filings?.recent
  requireValid(Array.isArray(r?.form)&&r.form.length<=40000)
  const reports=[]
  for(const [i,form] of r.form.entries()){
    if(!/^10-[KQ](?:\/A)?$/.test(form))continue
    const periodEnd=r.reportDate?.[i],accepted=r.acceptanceDateTime?.[i],filed=r.filingDate?.[i]
    const accession=r.accessionNumber?.[i],doc=r.primaryDocument?.[i]
    if(!instant(accepted)||!valid(filed)||!valid(periodEnd)||periodEnd>filed||filed>cutoff.slice(0,10)||
      Date.parse(accepted)>Date.parse(cutoff)||Date.parse(accepted)<Date.parse(periodEnd)||
      !/^\d{10}-\d{2}-\d{6}$/.test(accession)||!/^[-a-zA-Z0-9_][a-zA-Z0-9_.-]*\.html?$/i.test(doc))continue
    reports.push({form,accession,periodEnd,filed,accepted,url:'https://www.sec.gov/Archives/edgar/data/'+Number(cik)+'/'+accession.replaceAll('-','')+'/'+doc})
  }
  reports.sort((a,b)=>b.periodEnd.localeCompare(a.periodEnd)||Date.parse(b.accepted)-Date.parse(a.accepted))
  if(!reports.length)throw Error('no_eligible_report')
  return reports[0]
}
// Cash flow covers the fiscal year to date. Income covers one quarter or
// a complete fiscal year. Never combine them into ratios or derive FCF.
function select(gaap,report,bank,issues){
  const out={},annual=report.form.startsWith('10-K')
  for(const [field,concepts] of Object.entries(tags)){
    // Bank customer-contract revenue can exclude interest and other businesses.
    if(bank?field==='revenue':field==='netInterestIncome')continue
    if(field==='consolidatedProfit'&&out.netIncome)continue
    const unit=field==='eps'?'USD/shares':'USD'
    const balance=['cash','assets'].includes(field),flow=['capex','operatingCashFlow'].includes(field)
    for(const concept of concepts){
      const entries=gaap[concept]?.units?.[unit]
      if(!Array.isArray(entries))continue
      const validRows=entries.filter(row=>{
        if(row?.accn!==report.accession||row.form!==report.form||row.filed!==report.filed||
          row.end!==report.periodEnd||!Number.isFinite(row.val)||Math.abs(row.val)>Number.MAX_SAFE_INTEGER||
          (balance&&row.val<0))return false
        if(balance)return row.start==null
        if(!valid(row.start))return false
        const n=days(row.start,row.end)+1
        if(annual)return n>=350&&n<=378
        // An issuer with four 12-week quarters and a longer Q4 is accepted.
        if(!flow)return n>=75&&n<=105
        const q=({Q1:1,Q2:2,Q3:3})[row.fp]
        return q&&n>=q*82-7&&n<=q*93+12
      })
      if(!validRows.length)continue
      const row=validRows[0]
      if(validRows.some(s=>s.val!==row.val||s.start!==row.start)){
        issues.push('ambiguous_'+field)
        break
      }
      out[field]={concept:'us-gaap:'+concept,unit,value:row.val,periodStart:row.start??null,periodEnd:row.end,
        basis:balance?'instant':annual?'fiscal_year':flow?'year_to_date':'quarter',accession:row.accn}
      break
    }
  }
  return out
}
export async function filings(symbol,asOf,env,fetchImpl=fetch){
  if(typeof symbol!=='string'||!Object.hasOwn(ids,symbol)||!instant(asOf))throw Error('invalid_request')
  const cik=fmt(ids[symbol]),bank=['JPM','BAC','GS'].includes(symbol)
  const res={symbol,asOf,cik,status:'missing',recent8K:[],filing:null,ageDays:null,facts:{},sources:[],issues:[],
    comparable:false,scope:bank?'bank_single_filing':'single_filing'}
  if(symbol==='XOM'){
    if(Date.parse(asOf)<Date.parse('2026-07-02')){res.issues.push('before_successor');return res}
    res.predecessor={cik:'0000034088',effective:'2026-07-01',inherited:false,
      url:'https://www.sec.gov/Archives/edgar/data/2115436/000119312526291990/d71068d8k12b.htm'}
  }
  const ua=env?.SEC_USER_AGENT
  const contact=typeof ua==='string'&&/^[\x20-\x7e]{8,360}$/.test(ua)&&
    /[a-z]{3,}[^\r\n]*\s/i.test(ua)&&
    (/https:\/\/github\.com\/MaorBuskila\/TradingAgents\/issues(?:$|[\s)])/i.test(ua)||
     (/[A-Za-z0-9.+_-]+@[a-z0-9.-]+\.[a-z]+/i.test(ua)&&!/no-?reply/i.test(ua)))
  if(!contact){
    res.issues.push('contact_required')
    return res
  }
  const cutoff=new Date(asOf).toISOString()
  let source={id:'SEC-submissions',status:'unavailable',count:0,url:sec+'submissions/CIK'+cik+'.json'}
  res.sources.push(source)
  try{
    const sub=await read(source.url,ua,fetchImpl,7*1024*1024)
    res.recent8K=recent8K(sub,symbol,cutoff)
    const report=latest(sub,symbol,cik,cutoff)
    if(symbol==='XOM'&&report.periodEnd<'2026-07-01')throw Error('no_eligible_report')
    res.filing=report
    res.ageDays=days(report.periodEnd,cutoff.slice(0,10))
    res.status='partial'
    source.status='ok'
    source.count=1
    if(res.ageDays>150)res.issues.push('stale_report')
    if(report.form.endsWith('/A'))res.issues.push('amendment_needs_review')
    source={id:'SEC-companyfacts',status:'unavailable',count:0,url:sec+'api/xbrl/companyfacts/CIK'+cik+'.json'}
    res.sources.push(source)
    const data=await read(source.url,ua,fetchImpl,20*1024*1024)
    if(fmt(data?.cik)!==cik)throw Error('identity_mismatch')
    requireValid(data?.facts?.['us-gaap']&&typeof data.facts['us-gaap']==='object')
    res.facts=select(data.facts['us-gaap'],report,bank,res.issues)
    source.count=Object.keys(res.facts).length
    source.status='ok'
    for(const key of ['netIncome','assets','operatingCashFlow'])if(!res.facts[key]&&!(key==='netIncome'&&res.facts.consolidatedProfit))res.issues.push('missing_'+key)
    if(!res.issues.length)res.status='ready'
  }catch(e){
    source.status=errors.has(e?.message)?e.message:'invalid'
    res.issues.push(source.id+':'+source.status)
  }
  return res
}
