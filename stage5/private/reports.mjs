// Server-only Node 24 adapter. Both policy and ingest paths come from the host.
import {DatabaseSync} from 'node:sqlite'
import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto'
import {closeSync, lstatSync, mkdirSync, openSync, realpathSync} from 'node:fs'
import {isAbsolute, join, resolve} from 'node:path'
import {review} from '../index.mjs'
import {renderBrief} from '../ui.mjs'
import {subject} from './identity.mjs'
export {siteIdentity} from './identity.mjs'

function valid(day) {
  return typeof day==='string' && /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day
}
const headers = {
  'cache-control':'private, no-store, max-age=0',
  'content-type':'text/html; charset=utf-8',
  'referrer-policy':'no-referrer',
  'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'x-content-type-options':'nosniff'
}
const hidden = () => new Response(null,{status:404, headers})

function database(dir) {
  if (!isAbsolute(dir)) throw Error('absolute directory required')
  mkdirSync(dir,{mode:0o700, recursive:true})
  const parent = lstatSync(dir)
  if (!parent.isDirectory() || realpathSync(dir)!==resolve(dir) ||
      parent.uid!==process.getuid() || parent.mode & 0o077) throw Error('unsafe report directory')
  const path = join(dir,'reports.sqlite')
  try { closeSync(openSync(path,'wx',0o600)) } catch (e) { if(e.code!=='EEXIST') throw e }
  const file = lstatSync(path)
  if(!file.isFile() || file.nlink!==1 || file.uid!==process.getuid() || file.mode & 0o077)
    throw Error('unsafe report file')
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF;
    CREATE TABLE IF NOT EXISTS reports(
      day TEXT PRIMARY KEY, nonce BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL
    ) STRICT`)
  return db
}

export function openReports({dir, ownerId, key, authenticate}) {
  if(!subject(ownerId) || !Buffer.isBuffer(key) || key.length !== 32 || typeof authenticate!=='function')
    throw Error('private configuration required')
  const db = database(dir)
  const secret = Buffer.from(key)
  const get = db.prepare('SELECT nonce, ciphertext, tag FROM reports WHERE day=?')
  const insert = db.prepare('INSERT INTO reports VALUES (?,?,?,?) ON CONFLICT(day) DO NOTHING')
  const binding = date => Buffer.from(JSON.stringify(['stage5/v1',ownerId,date]))
  function read(date) {
    const row = get.get(date)
    if (!row) return null
    const cipher = createDecipheriv('aes-256-gcm',secret,row.nonce,{authTagLength:16})
    cipher.setAAD(binding(date))
    cipher.setAuthTag(row.tag)
    return Buffer.concat([cipher.update(row.ciphertext),cipher.final()]).toString('utf8')
  }
  function ingest({prices,ledger,date,tsv}) {
    if (!valid(date)) throw Error('invalid session')
    const view = review(prices, ledger, date, tsv)
    if (view.date!==date || view.reports.length!==5 ||
        !view.reports.slice(0,2).every(r=>r.role==='בתיק השמור') ||
        !view.reports.slice(2,4).every(r=>r.role==='מחוץ לתיק')) throw Error('unverified portfolio slots')
    const payload = JSON.stringify(view)
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm',secret,nonce)
    cipher.setAAD(binding(date))
    const ciphertext = Buffer.concat([cipher.update(payload,'utf8'),cipher.final()])
    const result = insert.run(date,nonce,ciphertext,cipher.getAuthTag())
    if (!result.changes && read(date)!==payload) throw Error('different snapshot already stored')
    return result.changes
  }
  async function respond(request,{expected,mode='off'}={}) {
    try {
      if(request.method!=='GET' || !['portfolio','five'].includes(mode) ||
         !valid(expected) || await authenticate(request)!==ownerId) return hidden()
      const view = JSON.parse(read(expected))
      if (view?.date!==expected || view.reports.length!==5) return hidden()
      if (mode==='portfolio') view.reports = view.reports.slice(0,2)
      return new Response(renderBrief(view),{headers})
    } catch { return hidden() }
  }
  return {ingest,respond,close(){db.close();secret.fill(0)}}
}
