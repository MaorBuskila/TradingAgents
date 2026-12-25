// Counts only. Never feed provider text back to an LLM or promote a headline to claim evidence.
export function newsCoverage({symbol,roles,evidence,research}) {
  if (!/^[A-Z]{1,10}$/.test(symbol) || !Array.isArray(roles) || !Array.isArray(evidence))
    throw Error('Invalid Dev snapshot')
  const role=roles.find(r=>r.id==='news')
  const tone=research?.headlineTone
  const contextRows=Array.isArray(tone?.evidence)?tone.evidence.length:null
  const available=research?.eligible?.includes('news')===true &&
    Array.isArray(research.gaps) && !research.gaps.includes('news') &&
    Array.isArray(role?.missing) && !role.missing.includes('get_news')
  const sourceRows=evidence.filter(e=>e.tool==='get_news' && e.symbol===symbol && e.data!=null).length
  return {symbol,contextRows,sourceRows,status:available&&sourceRows?'needs-article-validation':'missing-news-evidence',claimVerified:false}
}

export function pageAudit(event,cutoff) {
  if(event?.type!=='tool.completed'||!/^e[1-9]\d*$/.test(event.evidence)||
     event.articleSourcesScope!=='page-metadata-only'||!Array.isArray(event.articleSources)||
     !Number.isFinite(Date.parse(cutoff))||!cutoff.endsWith('Z')) throw Error('Unverified page')
  const seen=new Set()
  return event.articleSources.map((row,i)=>{
    let reason=null
    let url
    try {url=new URL(row.url)}catch{}
    if(row.path!=='articles['+i+']'||!row.articleId||seen.has(row.articleId)) reason='identity'
    else if(url?.protocol!=='https:'||url.username||url.password||!row.publisher||!row.title)reason='metadata'
    else if(row.timeKind!=='published'||!Number.isFinite(Date.parse(row.publishedAt))||
        !row.publishedAt.endsWith('Z'))reason='time-unknown'
    else if(Date.parse(row.publishedAt)>Date.parse(cutoff))reason='after-cutoff'
    seen.add(row.articleId)
    return {evidence:event.evidence,index:i,reason,claimVerified:false}
  })
}
