// Server-only. This module depends on Web Crypto and the D1 API only.
import {siteIdentity,subject} from './identity.mjs'

const utf8 = new TextEncoder()
const decode = new TextDecoder('utf-8',{fatal:true})
const date = s => typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s
const shape = (item,fields) => item && typeof item==='object' && !Array.isArray(item) &&
  Object.keys(item).every(k=>fields.includes(k))
const renderable = item => Object.entries(item).every(([k,v])=>typeof v==='string'||(k==='value'&&Number.isFinite(v)))
const roles = ['בתיק','בתיק','מחוץ לתיק','מחוץ לתיק','מעקב מתחלף']
function check(snapshot) {
  if(!shape(snapshot,['day','entries']) || !date(snapshot.day) ||
     !Array.isArray(snapshot.entries) || snapshot.entries.length!==5 ||
     new Set(snapshot.entries.map(e=>e.symbol)).size!==5) throw Error('invalid snapshot')
  for (const [i,e] of snapshot.entries.entries()) {
    if(!shape(e,['day','symbol','role','summary','close','change','report','sources','notices']) ||
       e.day!==snapshot.day || e.role!==roles[i] || typeof e.symbol!=='string' || !/^[A-Z]{1,6}$/.test(e.symbol) ||
       typeof e.summary!=='string' || !e.summary.trim() || !Number.isFinite(e.close) || e.close<=0 ||
       !Number.isFinite(e.change) || !Array.isArray(e.notices) || !e.notices.every(n=>shape(n,['id','message'])&&subject(n.id)&&subject(n.message)) ||
       !Array.isArray(e.sources) || e.sources.length!==1 ||
       !/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d{18}\/[\w.-]+\.html?$/.test(e.sources[0]) ||
       !shape(e.report,['limitations','evidence','trace']) ||
       !Array.isArray(e.report.limitations) || !e.report.limitations.every(x=>typeof x==='string') ||
       !Array.isArray(e.report.evidence) || !e.report.evidence.some(item=>item.source===e.sources[0]) ||
       !e.report.evidence.every(item=>shape(item,['id','label','value','source','unit']) && renderable(item)) ||
       !Array.isArray(e.report.trace) || !e.report.trace.every(t=>shape(t,['name','reason','agent','task']) && renderable(t)))
      throw Error('invalid projected report')
  }
}
const bytes = value => new Uint8Array(value)

function archive({db,ownerId,key}) {
  if(!subject(ownerId) || !(key instanceof Uint8Array) || key.byteLength!==32)
    throw Error('private configuration required')
  const secret = crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt','decrypt'])
  const cipher = (day,iv)=>({name:'AES-GCM',iv,tagLength:128,
    additionalData:utf8.encode(JSON.stringify(['stage5/d1/v1',ownerId,day]))})
  async function load(day) {
    const row = await db.prepare(`SELECT nonce, payload FROM stage5_reports
      WHERE user_id=? AND day=? AND EXISTS
      (SELECT 1 FROM portfolio_draft WHERE id='primary' AND user_id=stage5_reports.user_id)`)
      .bind(ownerId,day).first()
    if(!row) return null
    const plaintext = await crypto.subtle.decrypt(cipher(day,bytes(row.nonce)),await secret,bytes(row.payload))
    return decode.decode(plaintext)
  }
  return {load,secret,cipher}
}

// Read authorization rechecks the v21 primary-draft binding on every invocation.
// Mode and market/session date are trusted server policy, never request fields.
export function openD1(options) {
  const {db,getChatGPTUser,ownerId} = options
  const authenticate = siteIdentity(getChatGPTUser,db)
  const {load} = archive(options)
  return {async read({expected,mode='off'}={}) {
    try {
      if(!date(expected) || !['five','portfolio'].includes(mode) || await authenticate()!==ownerId)
        return null
      const snapshot = JSON.parse(await load(expected))
      check(snapshot)
      if(snapshot.day!==expected) return null
      return {day:expected,entries:snapshot.entries.slice(0,mode==='five'?5:2)}
    } catch { return null }
  }}
}

// Trusted import only. Never expose initialize or put as public routes.
// Call with the validated five-item output of stage4c.project for this owner.
export function writerD1(options) {
  const {db,ownerId} = options
  const {load,secret,cipher} = archive(options)
  return {
    initialize:()=>db.prepare(`CREATE TABLE IF NOT EXISTS stage5_reports(
      user_id TEXT NOT NULL, day TEXT NOT NULL, nonce BLOB NOT NULL, payload BLOB NOT NULL,
      PRIMARY KEY(user_id, day))`).run(),
    async put(snapshot) {
      const body = JSON.stringify(snapshot)
      const copy = JSON.parse(body)
      check(copy)
      const day = copy.day
      const nonce = crypto.getRandomValues(new Uint8Array(12))
      const payload = await crypto.subtle.encrypt(cipher(day,nonce),await secret,utf8.encode(body))
      const result = await db.prepare(`INSERT INTO stage5_reports(user_id,day,nonce,payload)
        SELECT user_id,?,?,? FROM portfolio_draft WHERE id='primary' AND user_id=?
        ON CONFLICT(user_id,day) DO NOTHING`).bind(day,nonce.buffer,payload,ownerId).run()
      if(result.meta.changes===1) return 1
      if(await load(day)!==body) throw Error('unbound owner or conflicting report')
      return 0
    }
  }
}
