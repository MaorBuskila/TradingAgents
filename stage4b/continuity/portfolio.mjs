// Host injects the owner-authorized, project-scoped Sites reader. Never log its rows.
function requireValid(ok) {
  if (!ok) throw Error('Unverified portfolio snapshot')
}

function instant(s) {
  requireValid(typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s))
  const ms = Date.parse(s)
  requireValid(Number.isFinite(ms) && new Date(ms).toISOString() === s.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z'))
  return ms
}

function positionsOnly(raw, projection) {
  requireValid(typeof raw === 'string')
  if (projection.truncated) {
    // Only the trailing pending list may be clipped. Never reconstruct any account.
    const boundary = raw.indexOf(',"pending":[')
    requireValid(projection.truncated_values === 1 && boundary > 0 &&
      raw.endsWith('… [truncated for model]') && raw.slice(0,boundary).endsWith('}]'))
    raw = raw.slice(0,boundary) + '}'
  } else {
    requireValid(projection.truncated === false && projection.truncated_values === 0)
  }
  let data
  try { data = JSON.parse(raw) } catch { throw Error('Incomplete portfolio accounts') }
  requireValid(Array.isArray(data?.accounts) && data.accounts.length > 0)
  return data.accounts.flatMap(account => {
    requireValid(Array.isArray(account?.positions))
    return account.positions
  })
}

export async function portfolio(read, cutoff) {
  const at = instant(cutoff)
  async function page(table_name) {
    const response = await read({table_name,offset:0,limit:25})
    const p = response?.model_projection
    // A single primary draft and no edits are the only supported ownership model.
    requireValid(response?.table_name === table_name && response.offset === 0 &&
      response.has_more === false && Array.isArray(response.rows) &&
      p?.next_offset === null && p.omitted_rows === 0 && p.omitted_columns === 0)
    return response
  }
  const draft = await page('portfolio_draft')
  const record = draft.rows[0]
  requireValid(draft.rows.length === 1 && record?.id === 'primary' && instant(record.created) <= at)
  const edits = await page('portfolio_edits')
  requireValid(edits.rows.length === 0 && edits.model_projection.truncated === false &&
    edits.model_projection.truncated_values === 0)
  const holdings = new Set()
  for (const row of positionsOnly(record.original,draft.model_projection)) {
    requireValid(typeof row?.symbol === 'string' && Number.isFinite(row.value) &&
      typeof row.needsCheck === 'boolean')
    if (row.value > 0 && !row.needsCheck && /^[A-Z]{1,6}$/.test(row.symbol)) holdings.add(row.symbol)
  }
  requireValid(holdings.size > 0)
  return {holdings:[...holdings],effectiveAt:record.created}
}
