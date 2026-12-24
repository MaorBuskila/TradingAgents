// Read-only morning screen. Callers provide the same two completed sessions
// for every symbol, plus optional lists of independently verified symbols.
// A flag selects research only. It cannot modify a thesis or authorize trades.
import { SYMBOLS } from '../alpaca/adapter.mjs'
import { agentBundle } from '../alpaca/agents.mjs'

function session(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const d = new Date(day)
  return Number.isFinite(+d) && d.toISOString().slice(0,10) === day &&
    ![0,6].includes(d.getUTCDay())
}

function measure(symbol, bars, day, previous, holdings, thesis) {
  if (!Array.isArray(bars) || bars.at(-1)?.day !== day || bars.at(-2)?.day !== previous) return null
  let packet
  try {
    packet = agentBundle(symbol, bars)
  } catch (error) {
    if (error instanceof TypeError) return null
    throw error
  }
  const { close, volume } = packet.latest
  const { rsi_14:rsi, close_50_sma:ma50, atr } = packet.indicators
  const prevClose = bars.at(-2).close
  const prevMa50 = bars.slice(-51,-1).reduce((sum, b) => sum + b.close, 0) / 50
  const prevVol20 = bars.slice(-21,-1).reduce((sum, b) => sum + b.volume, 0) / 20
  const pct = (close - prevClose) * 100 / prevClose
  const volRatio = volume / prevVol20
  if (![pct,volRatio,prevVol20,prevMa50].every(Number.isFinite)) return null
  const cross = prevClose <= prevMa50 && close > ma50 ? 'up'
    : prevClose >= prevMa50 && close < ma50 ? 'down' : null
  // Ignore machine noise at the inclusive 1.5% and 3% boundaries.
  const magnitude = Math.abs(pct) + 1e-12
  const material = magnitude >= 3 || (magnitude >= 1.5 && (volRatio >= 1.5 || cross !== null))
  const priority = pct < 0 && holdings.has(symbol) ? 'risk' : thesis.has(symbol) ? 'thesis' : 'watch'
  return {symbol,close,prevClose,pct,rsi,ma50,prevMa50,atr,volRatio,cross,material,priority}
}

const order = {risk:0,thesis:1,watch:2}
export function scan(seriesBySymbol, {day,previous,holdings=[],thesis=[]}) {
  if (!session(day) || !session(previous) || day <= previous) throw new TypeError('invalid_sessions')
  if (!Array.isArray(holdings) || !Array.isArray(thesis)) throw new TypeError('invalid_verified_lists')
  const held = new Set(holdings), changes = new Set(thesis)
  const rows = [], missing = []
  for (const symbol of SYMBOLS) {
    const row = measure(symbol,seriesBySymbol?.[symbol],day,previous,held,changes)
    if (row) rows.push(row)
    else missing.push(symbol)
  }
  rows.sort((a,b) => Number(b.material)-Number(a.material) ||
    order[a.priority]-order[b.priority] || Math.abs(b.pct)-Math.abs(a.pct) ||
    (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0))
  const top = rows.filter(r => r.material).slice(0,3)
  return {day,previous,total:SYMBOLS.length,covered:rows.length,missing,rows,top,
    selected:top[0]?.symbol ?? null,gate:'Wait',trading_approved:false}
}
