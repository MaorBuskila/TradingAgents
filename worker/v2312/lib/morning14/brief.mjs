import { scan } from './scan.mjs'
import { snapshot } from '../alpaca/snapshot.mjs'
export { sessions,project } from '../alpaca/snapshot.mjs'

function narrative(r) {
  const up=r.pct>0, above=r.close>=r.ma50, price='$'+r.ma50.toFixed(2)
  const vol=Math.round(r.volRatio*100)+'%'
  const direction=above?'מעל':'מתחת'
  const crossing=r.cross?(above?'המניה חצתה כלפי מעלה את ממוצע 50 הימים':'המניה ירדה מתחת לממוצע 50 הימים'):
    (up?'אחרי העלייה המניה עדיין':'אחרי הירידה המניה עדיין')+' '+direction+(above?' ממוצע 50 הימים':' לממוצע 50 הימים')
  const why=crossing+' ('+price+'). המחזור היה '+vol+' מממוצע 20 הימים הקודמים.'
  const trigger=r.cross?'האם הסגירה הבאה תישאר '+direction+ (above?' הממוצע':' לממוצע')+' במחזור גבוה יותר?':
    (above===up?'האם הכיוון יישמר בסגירה נוספת במחזור מעל הממוצע?':'האם המחיר יחזור אל מעבר לממוצע בסגירות הבאות?')
  return {...r,why,trigger}
}
export function describe(result) {
  return {...result,top:result.top.map(narrative),source:'Alpaca SIP',basis:'raw',currency:'USD',
    scope:'watchlist',analysis:null}
}

export async function current(db,now=Date.now()) {
  const {pair,bySymbol,checks}=await snapshot(db,now)
  const review=Object.keys(checks).filter(s=>checks[s].status==='review')
  const priceOnly={}
  for(const s of review){
    if(checks[s].volumeOnly){
      const close=bySymbol[s].at(-1).close,prevClose=bySymbol[s].at(-2).close
      priceOnly[s]={close,prevClose,pct:(close-prevClose)*100/prevClose}
    }
    delete bySymbol[s]
  }
  return {...describe(scan(bySymbol,pair)),review,checks,priceOnly}
}
