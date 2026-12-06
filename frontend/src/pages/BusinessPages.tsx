import { useEffect, useState } from 'react'
import { MicModal } from '../components/MicModal'
import { api, authenticatedFetch } from '../api/client'
import { useResource } from '../api/useResource'
import type { Language, Metrics } from '../types'

export const money = (paise: number) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR',
}).format(paise / 100)

const measures = [
  ['gross_sales_paise', 'Gross sales'], ['collected_paise', 'Collected payments'],
  ['refunds_paise', 'Refunds'], ['net_sales_paise', 'Net sales'],
  ['expenses_paise', 'Expenses'], ['estimated_missed_paise', 'Estimated missed revenue'],
] as const

function Summary({ result }: { result: Metrics }) {
  const maximum = Math.max(1, ...result.daily.map(row => row.total_paise))
  return <>
    <p className="muted">{result.start} to {result.end} · Store ledger</p>
    <dl className="business-grid">{measures.map(([key, label]) => <div className="business-card" key={key}>
      <dt>{label}</dt><dd>{result[key] === null ? 'Insufficient price or quantity data' : money(result[key])}</dd>
    </div>)}</dl>
    <p className="muted">Last recorded payment {result.last_payment_sync ? new Date(result.last_payment_sync).toLocaleString('en-IN') : 'unavailable'}</p>
    {result.daily.length > 0 && <section aria-label="Daily gross sales" className="business-chart">
      <h3>Daily gross sales</h3>
      {result.daily.map(row => <div key={row.day}>
        <span>{row.day}</span><meter min={0} max={maximum} value={row.total_paise} aria-label={row.day} /><strong>{money(row.total_paise)}</strong>
      </div>)}
    </section>}
    <h3>Top unmet demand</h3>
    {result.top_unmet.length ? <ul>{result.top_unmet.map(row =>
      <li key={row.product_name}>{row.product_name} · {row.requests} requests</li>)}</ul> : <p>No requests in this period.</p>}
  </>
}

export function AnalyticsPage({ language }: { language: Language }) {
  const [period, setPeriod] = useState<'today' | 'yesterday' | 'month'>('today')
  const [query, setQuery] = useState('')
  const [voice, setVoice] = useState(false)
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof api.ask>>>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [expense, setExpense] = useState('')
  const [amount, setAmount] = useState('')
  const [revision, setRevision] = useState(0)
  const [metrics, setMetrics] = useState<Metrics>()

  useEffect(() => {
    const controller = new AbortController()
    setMetrics(undefined)
    void api.analytics(period, controller.signal).then(setMetrics).catch(() => {
      if (!controller.signal.aborted) setNotice('Sales summary is unavailable.')
    })
    return () => controller.abort()
  }, [period, revision])

  async function ask(text = query) {
    setBusy(true)
    setNotice('')
    setAnswer(undefined)
    try { setAnswer(await api.ask(text, language)) }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Unable to answer.') }
    finally { setBusy(false) }
  }

  async function saveExpense() {
    setBusy(true)
    try {
      await api.recordExpense(expense, Math.round(Number(amount) * 100))
      setExpense(''); setAmount(''); setNotice('Expense recorded.'); setRevision(value => value + 1)
    } catch { setNotice('Unable to record the expense.') }
    finally { setBusy(false) }
  }

  return <section className="form-stack">
    <h1>Revenue and accounting</h1>
    <form className="form-stack" onSubmit={event => { event.preventDefault(); void ask() }}>
      <label>Ask about your business<input required maxLength={1000} value={query}
        onChange={event => setQuery(event.target.value)} placeholder="Aaj kitni sales hui?" /></label>
      <button className="button primary" disabled={busy}>{busy ? 'Checking records…' : 'Ask Kiraiva'}</button>
    </form>
    <button className="button secondary" type="button" disabled={busy} onClick={() => setVoice(true)}>Ask by voice</button>
    {voice && <MicModal language={language} input={{ client_note_id: 'analytics', transcript: query, language }}
      billing={{ sample: 'Aaj kitni sales hui?', prompt: 'Ask about sales, unmet demand, promises, or restocking.' }}
      busy={busy} error={false} onClose={() => setVoice(false)} onAnalyze={note => {
        setQuery(note.transcript); setVoice(false); void ask(note.transcript)
      }} />}
    {notice && <p role="status">{notice}</p>}
    {answer && <section className="business-card" aria-live="polite">
      <h2>Business answer</h2>
      <p className="muted">{answer.mode === 'live_ai' ? 'Gemini' : 'Limited fallback'} · {answer.source} · {new Date(answer.as_of).toLocaleString('en-IN')}</p>
      {answer.summary && 'speechSynthesis' in window && <button className="button secondary" type="button" onClick={() => {
        const amount = (answer.summary!.gross_sales_paise / 100).toFixed(2)
        const message = new SpeechSynthesisUtterance({
          en: `Gross sales were ${amount} rupees.`, hinglish: `Kul bikri ${amount} rupaye thi.`,
          hi: `कुल बिक्री ${amount} रुपये थी।`, bn: `মোট বিক্রি ${amount} টাকা।`,
        }[language])
        message.lang = { en: 'en-IN', hinglish: 'hi-IN', hi: 'hi-IN', bn: 'bn-IN' }[language]
        speechSynthesis.cancel(); speechSynthesis.speak(message)
      }}>Read sales aloud</button>}
      {answer.summary && <Summary result={answer.summary} />}
      {answer.today && <Summary result={answer.today} />}
      {answer.yesterday && <Summary result={answer.yesterday} />}
      {answer.promises && <ul>{answer.promises.map(promise => <li key={promise.id}>{promise.product_name} · {promise.customer_name} · {promise.due_date ?? 'Date unset'}</li>)}</ul>}
      {answer.items && <ul>{answer.items.map(item => <li key={item.id}>{item.product_name} · {item.customer_count} requests</li>)}</ul>}
    </section>}
    <label>Date range<select value={period} onChange={event => setPeriod(event.target.value as typeof period)}>
      <option value="today">Today</option><option value="yesterday">Yesterday</option><option value="month">This month</option>
    </select></label>
    {metrics ? <Summary result={metrics} /> : <p aria-live="polite">Loading ledger…</p>}
    <form className="form-stack" onSubmit={event => { event.preventDefault(); void saveExpense() }}>
      <h2>Record an expense</h2>
      <label>Description<input required maxLength={120} value={expense} onChange={event => setExpense(event.target.value)} /></label>
      <label>Amount (INR)<input required type="number" step=".01" min=".01" max="100000000" value={amount} onChange={event => setAmount(event.target.value)} /></label>
      <button className="button secondary" disabled={busy}>Confirm expense</button>
    </form>
  </section>
}

export function SettingsPage({ payments }: { payments: boolean }) {
  const [status, setStatus] = useState('')
  const [name, setName] = useState('')
  const [qr, setQr] = useState('')
  const [file, setFile] = useState<File>()
  const [inventory, setInventory] = useState({ product: '', unit: '', quantity: '' })
  const [revision, setRevision] = useState(0)
  const { data: settings } = useResource(api.settings, revision)
  const { data: ledger } = useResource(api.payments, revision)
  const { data: activity } = useResource(api.activity, revision)
  useEffect(() => {
    if (!payments || settings?.demo !== false) return
    let url = ''
    const controller = new AbortController()
    setQr('')
    void authenticatedFetch('/payments/qr', { signal: controller.signal }).then(async response => {
      if (!response.ok) return
      const image = await response.blob()
      if (!controller.signal.aborted) { url = URL.createObjectURL(image); setQr(url) }
    }).catch(() => undefined)
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [payments, revision, settings?.demo])

  async function upload() {
    if (!file) return
    setStatus('Uploading merchant QR…')
    try {
      const response = await authenticatedFetch('/payments/qr', { method: 'POST', body: file })
      if (!response.ok) throw new Error()
      setStatus('Merchant QR saved.')
      setRevision(value => value + 1)
    } catch { setStatus('Upload failed. Choose a valid PNG or JPEG under 2 MiB.') }
  }

  async function saveName() {
    try {
      await api.updateSettings(name)
      setStatus('Store name saved.')
      setRevision(value => value + 1)
    } catch { setStatus('Unable to save store name.') }
  }

  return <section className="form-stack">
    <h1>{payments ? 'Payments' : 'Business settings'}</h1>
    {status && <p role="status">{status}</p>}
    {payments ? <>
      {settings?.demo && <p className="business-card">Sandbox mode. Open a finalized unpaid invoice to record a simulated payment.</p>}
      {settings?.demo === false && <form className="form-stack" onSubmit={event => { event.preventDefault(); void upload() }}>
        <label>Official merchant QR<input type="file" accept="image/png,image/jpeg" onChange={event => setFile(event.target.files?.[0])} /></label>
        <button className="button secondary" disabled={!file}>Confirm QR upload</button>
        {qr && <img className="merchant-qr" src={qr} alt="Store merchant payment QR" />}
      </form>}
      <h2>Recorded transactions</h2>
      {!ledger?.length && <p>No transactions to show.</p>}
      {ledger?.map(row => <div className="business-card" key={row.id}>
        <a href={'#billing/' + row.bill_id}>Invoice #{row.bill_id}</a> · {money(row.amount_paise)} · {row.provider}
        {row.reconciliation && ' · ' + row.reconciliation}
      </div>)}
    </> : <>
      <p>{settings?.name ?? 'Loading store…'}</p>
      {settings?.demo === false && <form className="form-stack" onSubmit={event => { event.preventDefault(); void saveName() }}>
        <label>Store name<input minLength={1} maxLength={80} required value={name} onChange={event => setName(event.target.value)} /></label>
        <button className="button secondary">Confirm store name</button>
      </form>}
      <form className="form-stack" onSubmit={event => {
        event.preventDefault()
        void api.recordInventory(inventory.product, inventory.unit, Number(inventory.quantity))
          .then(() => { setStatus('Inventory saved.'); setRevision(value => value + 1) })
          .catch(() => setStatus('Unable to save inventory.'))
      }}>
        <h2>Update inventory</h2>
        <label>Product<input required maxLength={120} value={inventory.product} onChange={event => setInventory({ ...inventory, product: event.target.value })} /></label>
        <label>Unit<input required maxLength={30} value={inventory.unit} onChange={event => setInventory({ ...inventory, unit: event.target.value })} /></label>
        <label>On hand<input required type="number" min="0" max="1000000" step=".001" value={inventory.quantity}
          onChange={event => setInventory({ ...inventory, quantity: event.target.value })} /></label>
        <button className="button secondary">Confirm inventory</button>
      </form>
      <h2>Activity history</h2>
      {!activity?.length && <p>No recent activity.</p>}
      {activity?.map(event => <div className="business-card" key={event.id}>
        <strong>{event.kind.replaceAll('_', ' ')}</strong><br />
        <small>{new Date(event.created_at).toLocaleString('en-IN')} · {event.reference}</small>
      </div>)}
    </>}
  </section>
}
