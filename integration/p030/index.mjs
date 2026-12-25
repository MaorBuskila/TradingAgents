// Research-only entry point. The host supplies the worker, storage and each choice.
import {inspectPrices,checkSofi} from './data.mjs'
export {settlePrices} from './data.mjs'
export {audit,reconcile} from '../../cloud2432/lib/tauric32/audit.mjs'
export {decisionSample} from '../../p0/memory/decisions.mjs'
export {relativeOf} from '../../upstream/dist/compute/risk.js'
export {correlate} from '../../upstream/dist/compute/correlation.js'

export async function research(handle,store,request){
  const before=await handle(store,{action:'read'})
  const {input,budget}=before
  if(input?.symbol!=='NVDA'||budget?.provider_credits!==0||budget?.ai_credits!==0)
    throw Error('Unsupported lab scope or provider budget')
  const prices=inspectPrices(input,'NVDA')
  const state=request.action==='read'?before:await handle(store,request)
  if(state.run!==before.run||state.input?.priceId!==input.priceId||state.input?.manifest!==input.manifest)
    throw Error('Changed research input')
  const x=state.envelope
  if(state.status==='completed'&&(!x||x.symbol!==input.symbol||x.trading_approved!==false||
     x.usage?.ai_credits!==0||x.usage?.data_credits!==0||(!prices.eligible&&x.price?.final!==false)))
    throw Error('Unsafe terminal projection')
  return {state,prices,bank:checkSofi(),trading_approved:false}
}
