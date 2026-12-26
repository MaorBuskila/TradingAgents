// Server only. Supply the platform's getChatGPTUser and server configuration.
// Never accept the owner, viewer, session or mode from client parameters.
export const schema=`CREATE TABLE IF NOT EXISTS private_reviews (
 owner TEXT NOT NULL, session TEXT NOT NULL, payload TEXT NOT NULL,
 PRIMARY KEY(owner,session))`
export const cacheHeaders={'Cache-Control':'private, no-store','Vary':'Cookie, Authorization'}

function valid(data,day){
 return /^\d{4}-\d\d-\d\d$/.test(day)&&data?.day===day&&Array.isArray(data.entries)&&data.entries.length===5&&
  new Set(data.entries.map(e=>e.symbol)).size===5&&data.entries.every((e,i)=>
    e.day===day&&typeof e.symbol==='string'&&e.role===['בתיק','בתיק','מחוץ לתיק','מחוץ לתיק','מעקב מתחלף'][i]&&
    Number.isFinite(e.close)&&Number.isFinite(e.change)&&Array.isArray(e.notices)&&e.notices.every(n=>typeof n.id==='string'&&typeof n.message==='string')&&
    typeof e.summary==='string'&&Array.isArray(e.report?.limitations)&&Array.isArray(e.report?.trace)&&
    Array.isArray(e.report?.evidence)&&Array.isArray(e.sources)&&e.sources.length===1&&
    /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d{18}\/[\w.-]+\.html?$/.test(e.sources[0]))
}
// Trusted ingest only. Pass the full result of gate.project, never request JSON.
export async function save(db,owner,data){
 if(typeof owner!=='string'||!owner.trim()||!valid(data,data?.day))throw Error('invalid private batch')
 return db.prepare('INSERT INTO private_reviews(owner,session,payload) VALUES(?,?,?) ON CONFLICT(owner,session) DO UPDATE SET payload=excluded.payload')
  .bind(owner,data.day,JSON.stringify(data)).run()
}
export async function read({db,getChatGPTUser,owner,mode,expected}){
 try{
  if(typeof owner!=='string'||!owner.trim()||!['portfolio','five'].includes(mode)||!/^\d{4}-\d\d-\d\d$/.test(expected))return null
  if((await getChatGPTUser())?.userId!==owner)return null
  const row=await db.prepare('SELECT payload FROM private_reviews WHERE owner=? AND session=?').bind(owner,expected).first()
  const data=JSON.parse(row.payload)
  if(!valid(data,expected))return null
  return {day:expected,entries:data.entries.slice(0,mode==='five'?5:2)}
 }catch{return null}
}
