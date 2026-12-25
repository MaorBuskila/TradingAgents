import {events} from './events.mjs'
import {macro} from './macro.mjs'
import {social,posts} from './social.mjs'
import {rank,enrich} from './ranking.mjs'

async function optional(fn,id){
  try{return await fn()}catch{return {sources:[{id,status:'unavailable'}]}}
}
export async function screen(env,b,now){
  const [n,m,s]=await Promise.all([
    optional(()=>events(env,now,fetch,b.rows),'news'),optional(()=>macro(b.rows,now),'macro'),optional(()=>social(now),'social')
  ])
  return rank(b,n,m,s,now)
}
export async function supplement(bundle,b){
  return enrich(bundle,b,await optional(()=>posts(bundle.symbol,Date.parse(b.context.asOf)),'posts'))
}
