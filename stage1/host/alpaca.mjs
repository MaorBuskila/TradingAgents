// Bind only the read-only get_v2312_agent_inputs tool. It returns one bar
// and indicators over a stored series, not the underlying historical rows.
const requireValid=(value,field)=>{if(!value)throw Error('Invalid Alpaca '+field)}
const daily=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&
 Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d&&
 ![0,6].includes(new Date(d).getUTCDay())
const keys=['rsi_14','atr','macd','macds','macdh',...([20,50,100,200].map(n=>'close_'+n+'_sma'))]
export async function readAlpaca(getInputs){
 const result=await getInputs({symbol:'NVDA'})
 requireValid(!result?.isError&&result?.content?.length===1&&result.content[0]?.type==='text'&&
   typeof result.content[0].text==='string','MCP result')
 let input
 try{input=JSON.parse(result.content[0].text)}catch{throw Error('Invalid Alpaca JSON')}
 requireValid(input?.symbol==='NVDA'&&input.source==='Alpaca SIP'&&input.basis==='raw'&&
   input.currency==='USD'&&input.timeframe==='1Day','instrument')
 const {symbol,source,basis,currency,timeframe,day,firstDay,barCount,price}=input
 requireValid(price?.source===source&&price.basis===basis&&typeof price.priceId==='string'&&
   /^[a-f0-9]{64}$/.test(price.priceId),'snapshot')
 const q=price.quality
 requireValid(q?.status==='ok'&&[q.issues,q.warnings].every(a=>Array.isArray(a)&&!a.length)&&
   q.independentConfirmation===false&&input.trading_approved===false&&input.backtest_eligible===false,'quality')
 requireValid(daily(day)&&daily(firstDay)&&day<=new Date().toISOString().slice(0,10)&&
   firstDay<day&&Number.isSafeInteger(barCount)&&barCount>=200&&
   barCount<=1+(Date.parse(day)-Date.parse(firstDay))/86400000,'dates or coverage')
 const {open,high,low,close,volume}=input.latest??{}
 const latest={day,open,high,low,close,volume}
 requireValid([open,high,low,close].every(v=>Number.isFinite(v)&&v>0&&v>=low&&v<=high)&&
   Number.isSafeInteger(volume)&&volume>0,'OHLCV')
 const bars=input.evidence?.filter?.(e=>e?.tool==='get_stock_data')
 const e=bars?.[0]
 requireValid(bars?.length===1&&e.symbol===symbol&&e.firstDay===firstDay&&e.day===day&&e.count===barCount&&
   [input.latest,price.latest,e.latest].every(b=>(!Object.hasOwn(b??{},'symbol')||b.symbol===symbol)&&
     Object.keys(latest).every(k=>b?.[k]===latest[k])),'bar evidence')
 const indicators={}
 for(const key of keys){
   const value=input.indicators?.[key]
   const refs=input.evidence.filter(e=>e?.tool==='get_indicators'&&e.key===key)
   requireValid(Number.isFinite(value)&&refs.length===1&&refs[0].value===value,'indicator '+key)
   indicators[key]=value
 }
 requireValid(indicators.rsi_14>=0&&indicators.rsi_14<=100&&indicators.atr>=0&&
   keys.slice(5).every(k=>indicators[k]>0),'indicator range')
 return {symbol,source,priceId:price.priceId,day,firstDay,barCount,basis,currency,timeframe,
   latest,indicators,priceFinal:false,trading_approved:false}
}
