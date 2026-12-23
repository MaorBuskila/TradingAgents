import { useEffect, useState } from 'react'
import axios from 'axios'
import { ChevronDown, CircleAlert, CircleCheck, CircleMinus, Clock3, ShieldCheck, TriangleAlert } from 'lucide-react'
import './QualityCard.css'

const API_BASE = import.meta.env.VITE_API_BASE ?? '/api'
const labels = {
  price: 'Price', history: 'History', actions: 'Corp. actions',
  sec: 'SEC filings', news: 'News', social: 'Social', macro: 'Macro news',
}
const icons = { verified: CircleCheck, partial: CircleMinus, warning: TriangleAlert, blocked: CircleAlert, conflict: TriangleAlert }

type QualitySection = {
  id: keyof typeof labels
  status: keyof typeof icons
  detail: string
  issues: string[]
}
type Snapshot = {
  symbol: string
  day: string
  as_of: string
  captured_at: string
  stale: boolean
  quality?: 'verified' | 'warning' | 'blocked' | null
  gate: 'research_only' | 'wait'
  reasons: string[]
  sections: QualitySection[]
  attempts: { source: string; status: 'accepted' | 'unavailable'; reason?: string }[]
}
type Props = { ticker: string; day?: string }

const strings = (values: unknown) => Array.isArray(values) && values.every(v => typeof v === 'string')
const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day

function matches(info: Snapshot, ticker: string, day?: string) {
  return info.symbol === ticker && isDay(info.day) && (!day || info.day === day) &&
    [info.as_of, info.captured_at].every(t => typeof t === 'string' && Number.isFinite(Date.parse(t))) &&
    typeof info.stale === 'boolean' && ['research_only', 'wait'].includes(info.gate) &&
    strings(info.reasons) && Array.isArray(info.sections) && info.sections.length > 0 &&
    info.sections.every(s => Object.hasOwn(labels, s.id) && Object.hasOwn(icons, s.status) &&
      typeof s.detail === 'string' && strings(s.issues)) &&
    Array.isArray(info.attempts) && info.attempts.every(a => typeof a.source === 'string' &&
      ['accepted', 'unavailable'].includes(a.status) && (a.reason == null || typeof a.reason === 'string'))
}

function utc(stamp: string) {
  return new Date(stamp).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

function explain(lines: string[]) {
  return lines.map(line => line.replaceAll('_', ' ')).join(' · ')
}

function QualityRequest({ ticker, day }: Props) {
  const [result, setResult] = useState<Snapshot | 'failed' | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    axios.get<Snapshot | null>(`${API_BASE}/data-quality/${encodeURIComponent(ticker)}`, {
      params: day ? { day } : undefined, signal: controller.signal, timeout: 10000,
      headers: { 'Cache-Control': 'no-cache, no-store' },
    }).then(({ data }) => {
      if (controller.signal.aborted) return
      setResult(data === null || matches(data, ticker, day) ? data : 'failed')
    }).catch(() => {
      if (!controller.signal.aborted) setResult('failed')
    })
    return () => controller.abort()
  }, [ticker, day, retry])

  if (!result) return null
  if (result === 'failed') {
    return (
      <div role="status" className="quality-card quality-error">
        <CircleAlert size={16} aria-hidden />
        Quality checks unavailable for {ticker}.
        <button type="button" onClick={() => { setResult(null); setRetry(n => n + 1) }}>Retry</button>
      </div>
    )
  }

  const caption = day ? 'Separate quality snapshot' : 'Data quality'
  const accepted = result.attempts.filter(a => a.status === 'accepted').length
  return (
    <details className="quality-card">
      <summary>
        <span className="quality-head">
          <span className="quality-title"><ShieldCheck size={18} aria-hidden />{caption}</span>
          <span className={`quality-gate ${result.gate}`}>{result.gate === 'wait' ? 'Wait' : 'Research only'}</span>
          {result.quality && ['verified', 'warning', 'blocked'].includes(result.quality) && (
            <span className={`quality-status ${result.quality}`}>{result.quality}</span>
          )}
          {result.stale && <span className="quality-stale"><Clock3 size={13} aria-hidden />Expired</span>}
        </span>
        <span className="quality-meta">{ticker} · Market session <time dateTime={result.day}>{result.day}</time></span>
        <span className="quality-grid">
          {result.sections.map(s => {
            const Icon = icons[s.status]
            return (
              <span key={s.id}>
                {labels[s.id]}
                <span className={`quality-status ${s.status}`}><Icon size={13} aria-hidden />{s.status}</span>
              </span>
            )
          })}
        </span>
        <span className="quality-toggle">Checks and sources <ChevronDown size={15} aria-hidden /></span>
      </summary>
      <div className="quality-body">
        {day && <div>This same-session check was recorded separately from the report.</div>}
        <div className="quality-meta">News cutoff {utc(result.as_of)} · Captured {utc(result.captured_at)}</div>
        {result.reasons.length > 0 && <div className="quality-reasons">{explain(result.reasons)}</div>}
        {result.sections.map(s => (
          <div key={s.id} className="quality-row">
            <span>{labels[s.id]}</span>
            <div>{s.detail}{s.issues.length > 0 && <div className="quality-issue">{explain(s.issues)}</div>}</div>
          </div>
        ))}
        {result.attempts.length > 0 && (
          <>
            <div className="quality-heading">Source attempts · {accepted} of {result.attempts.length} accepted</div>
            {result.attempts.map((a, index) => (
              <div key={index} className="quality-row">
                <span>{a.source}</span>
                <div>
                  <span className={`quality-status ${a.status}`}>{a.status}</span>
                  {a.reason && <span> · {explain([a.reason])}</span>}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </details>
  )
}

export default function QualityCard({ ticker, day }: Props) {
  const symbol = ticker.trim().toUpperCase()
  if (!symbol || (day !== undefined && !isDay(day))) return null
  // Remount on navigation so even the first frame cannot show the previous session.
  return <QualityRequest key={JSON.stringify([symbol, day])} ticker={symbol} day={day} />
}
