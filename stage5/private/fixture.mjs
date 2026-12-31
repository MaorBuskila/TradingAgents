import {DatabaseSync} from 'node:sqlite'
import {openD1,writerD1} from './d1.mjs'
// SQLite executes the actual statements, including the owner predicate and conflict policy.
export function fixture() {
  const disk = new DatabaseSync(':memory:')
  disk.exec("CREATE TABLE portfolio_draft(id TEXT PRIMARY KEY,user_id TEXT); INSERT INTO portfolio_draft VALUES('primary','test-owner')")
  const db={prepare(sql) {
    const statement=disk.prepare(sql)
    return {
      run:()=>({meta:statement.run()}),
      first:()=>statement.get()??null,
      bind(...values) {
        const args=values.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x)
        return {
          run:()=>({meta:statement.run(...args)}),
          first:()=>{
            const row=statement.get(...args)
            if(!row)return null
            for (const key of Object.keys(row)) if(row[key] instanceof Uint8Array)row[key]=Array.from(row[key])
            return row
          }
        }
      }
    }
  }}
  const options={db,ownerId:'test-owner',key:crypto.getRandomValues(new Uint8Array(32)),
    getChatGPTUser:async()=>({userId:'test-owner',email:'owner@example.invalid'})}
  return {disk,options,reader:openD1(options),writer:writerD1(options)}
}
