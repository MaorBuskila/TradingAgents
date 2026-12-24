// English headline event direction only. Scores do not measure the views of
// investors or the public. The input is the bounded sample returned by news().
const names={
  NVDA:'Nvidia',AAPL:'Apple',MSFT:'Microsoft',AMZN:'Amazon',GOOGL:'Alphabet|Google',META:'Meta Platforms|Meta',
  TSLA:'Tesla',AVGO:'Broadcom',AMD:'Advanced Micro Devices|AMD',INTC:'Intel',QCOM:'Qualcomm',MU:'Micron',
  AMAT:'Applied Materials',LRCX:'Lam Research',ADI:'Analog Devices',TXN:'Texas Instruments',CSCO:'Cisco',
  ORCL:'Oracle',CRM:'Salesforce',IBM:'International Business Machines|IBM',ADBE:'Adobe',NFLX:'Netflix',
  COST:'Costco',WMT:'Walmart',HD:'Home Depot',NKE:'Nike',MCD:'McDonalds|McDonald',SBUX:'Starbucks',
  KO:'Coca Cola',PEP:'PepsiCo|Pepsi',PG:'Procter and Gamble',JNJ:'Johnson and Johnson|J and J',
  PFE:'Pfizer',MRK:'Merck',ABBV:'AbbVie',LLY:'Eli Lilly',UNH:'UnitedHealth|United Health',
  JPM:'JPMorgan|JP Morgan',BAC:'Bank of America',GS:'Goldman Sachs',V:'Visa',
  MA:'Mastercard|Master Card',XOM:'Exxon Mobil|ExxonMobil|Exxon',CVX:'Chevron',CAT:'Caterpillar',
  GE:'GE Aerospace|General Electric',BA:'Boeing',DIS:'Disney',CRH:'CRH',CTSH:'Cognizant'
}
const norm=t=>t.normalize('NFKD').toLowerCase().replace(/['’]/g,'').replace(/&/g,' and ')
  .replace(/[^a-z0-9]+/g,' ').trim()
const alias=Object.entries(names).map(([ticker,name])=>[ticker,
  new RegExp('\\b(?:'+name.toLowerCase()+')s?\\b','g')])
const scope='news_headlines_only', method='news-headline-events-v1'
const maxAge=48*3600000
const abstain=rule=>({sign:null,rule})
const date=t=>typeof t==='string'&&/(?:Z|[+-]\d\d:\d\d)$/.test(t)?Date.parse(t):NaN
function source(family){
  if(typeof family!=='string'||family.length>90)return null
  const f=norm(family)
  if(!f||/^(?:unknown|google|yahoo|wire releases|aggregator|unverified|n a|rss)(?: |$)/.test(f))return null
  if(/^kalkine\b/.test(f))return 'kalkine'
  if(/^(?:dow jones|wsj|marketwatch|barrons|wall street journal)\b/.test(f))return 'dow jones'
  return f
}
function issuer(title,target){
  // Explicit exchange/cashtag labels, named issuers, then clear ticker tokens.
  // A lone V or MA outside a symbol tag is not an issuer match.
  const ids=new Set()
  const mark=id=>{ids.add(id);return ' issuer '}
  const marked=title.replace(/(?:\$|(?:NASDAQ|NYSE|AMEX)\s*:\s*)([A-Z]{1,6})\b/g,(_,id)=>mark(id))
    .replace(/\(([A-Z]{1,5})\)/g,(s,id)=>['EPS','FY','YOY','USD','CEO','CFO'].includes(id)?s:mark(id))
    .replace(/\b[A-Z]{2,5}\b/g,id=>id!=="MA"&&Object.hasOwn(names,id)&&
      (!['CAT','DIS','COST','ADI','CRM','BA','MU','HD','GE','GS','KO','PG'].includes(id)||target===id)?mark(id):id)
  let line=norm(marked)
  for(const [id,pattern] of alias)line=line.replace(pattern,()=>mark(id))
  const body=norm(line).replace(/\bissuer(?: (?:co|corp|corporation|inc|plc|company|stock|shares|platforms|issuer))*\b/g,'issuer')
  return {line:body,multi:ids.size>1,matched:ids.has(target)}
}
const lead='(?:q[1-4]|[1-4]q|fy\\d{0,4}|20\\d\\d|fiscal|annual|quarterly|year|full|first|second|third|fourth|quarter|adjusted|its|the|new|revenue|sales|profit|eps|earnings|wall street|analyst|consensus)'
const mods='(?:'+lead+' ){0,7}'
const rule=(name,sign,pattern)=>({name,sign,re:new RegExp('\\b(?:'+pattern+')\\b')})
const eventRules=[]
for(const [sign,earn,guidance,passive,change] of [
  [1,'beats?|topped|tops|exceeds?|exceeded','raises?|raised|boosts?|boosted|lifts?|lifted|hikes?|hiked','raised|lifted|boosted|hiked','upgrade'],
  [-1,'miss(?:es|ed)?|fell short of|falls short of|trails?','cuts?|lower(?:s|ed)?|slashes|slashed|reduces?|reduced|trims?|trimmed','cut|lowered|slashed|trimmed|reduced','downgrade']
]){
  eventRules.push(
    rule('results_'+(sign===1?'beat':'miss'),sign,'issuer '+mods+'(?:'+earn+') '+mods+'(?:estimates?|expectations?|forecasts?|projections?|consensus)|issuer (?:reports?|posts?) '+mods+'(?:earnings|eps|revenue) '+(sign===1?'beat':'miss')),
    rule('outlook_'+(sign===1?'up':'down'),sign,'issuer (?:'+guidance+') '+mods+'(?:outlook|guidance|forecast)|issuer '+mods+'(?:outlook|guidance|forecast) (?:is |was )?(?:'+passive+')'),
    rule('target_'+(sign===1?'up':'down'),sign,'(?:'+guidance+') (?:its )?(?:issuer (?:price )?target|(?:price )?target (?:for|on) issuer)|issuer (?:price )?target (?:is |was )?(?:'+passive+')'),
    rule('analyst_'+change,sign,change+'(?:s|d) issuer|issuer (?:is |was |gets |got )?'+change+'d(?: by| at| to| from|$)|issuer (?:receives|gets) (?:an? )?(?:analyst )?'+change)
  )
}
const unchanged=rule('unchanged',0,'issuer (?:maintains|reaffirms|reiterates|keeps) '+mods+'(?:guidance|outlook|forecast)|issuer '+mods+'(?:guidance|outlook) (?:unchanged|reaffirmed)')
function direction(title,symbol){
  const {line,multi,matched}=issuer(title,symbol)
  if(multi)return abstain('multiple_issuers')
  if(!matched)return abstain('issuer_unverified')
  if(/[?？]/.test(title)||/\b(?:if|will|can|might|could|may|would|should|rumou?rs?|possibly|potential|poised|expected|expects?|likely|unlikely|preview|projected|predicted|predicts?|prediction|set to|on track|to report|hopes?|plans?|weighs?|looking to|proposed|speculation|speculates?|to beat|to miss|to raise|to cut|to upgrade|to downgrade)\b/.test(line))return abstain('speculative')
  if(/\b(?:no|never|not|neither|without|denies|denied|fails?|failed|avoids?|hardly|barely|false|despite|unless|cant|wont|isnt|doesnt|didnt|wasnt|couldnt|wouldnt|shouldnt|hasnt|havent|arent|dont)\b/.test(line))return abstain('negated_or_qualified')
  if(/\b(?:but|while|however|although|offset|versus|vs|mixed|as well as|alongside)\b/.test(line))return abstain('mixed')
  const repeated=line.replace(/\b(and|yet|then|as|after|also) (?:it )?(?=(?:raises?|cuts?|lowers?|beats?|misses|boosts?|lifts?|reduces?|trims?|hikes?|slash(?:es)?) )/g,'$1 issuer ')
  const found=eventRules.filter(r=>r.re.test(repeated))
  if(unchanged.re.test(line))found.push(unchanged)
  if(!found.length)return abstain('no_directional_event')
  if(new Set(found.map(r=>r.sign)).size>1)return abstain('mixed')
  return {sign:found[0].sign,rule:found[0].name}
}
function canonical(url){
  try{
    const u=new URL(url)
    if(u.protocol!=='https:'||u.username||u.password)return null
    return u.hostname.replace(/^www\./,'')+u.pathname.replace(/\/$/,'')
  }catch{return null}
}
export function tone(news){
  const symbol=news?.symbol,end=date(news?.asOf)
  const rows=Array.isArray(news?.items)?news.items:[]
  const evidence=[], votes=new Map(), seenUrls=new Set(),seenTitles=new Set()
  let positive=0,negative=0,neutral=0
  for(const [index,row] of rows.entries()){
    const family=source(row?.family), published=date(row?.publishedAt),link=canonical(row?.url)
    let outcome
    if(!Object.hasOwn(names,symbol)||!link||typeof row?.title!=='string'||row.title.length>450)outcome=abstain('invalid_input')
    else if(!Number.isFinite(end-published)||published>end||end-published>maxAge)outcome=abstain('outside_window')
    else if(!family)outcome=abstain('unattributed')
    else{
      const key=norm(row.title)
      if(seenUrls.has(link)||seenTitles.has(key))outcome=abstain('duplicate')
      else outcome=direction(row.title,symbol)
      seenUrls.add(link);seenTitles.add(key)
    }
    evidence.push({ref:'N'+(index+1),index,family,...outcome})
    if(outcome.sign===0)neutral++
    if(!outcome.sign)continue
    const v=votes.get(family)??{family,positive:0,negative:0}
    if(outcome.sign===1){positive++;v.positive++}else{negative++;v.negative++}
    votes.set(family,v)
  }
  const familyVotes=[...votes.values()].map(v=>({...v,vote:(v.positive-v.negative)/(v.positive+v.negative)}))
  const families=votes.size,classified=positive+negative,abstained=rows.length-classified-neutral
  const score=classified>=3&&families>=2?familyVotes.reduce((acc,v)=>acc+v.vote,0)/families:null
  return {scope,method,status:score!==null?'ready':rows.length?'partial':'missing',score,
    positive,negative,classified,families,neutral,abstained,familyVotes,evidence}
}
