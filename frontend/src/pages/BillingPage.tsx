import { useState } from 'react'
import { api, authenticatedFetch } from '../api/client'
import { useResource } from '../api/useResource'
import { MicModal } from '../components/MicModal'
import { ResourceNotice } from '../components/ResourceNotice'
import type { Bill, BillDraftLine, BillSummary, Language, Mode, NoteInput } from '../types'

const sample = '1 kg apples at ₹180 per kg; 0.5 L milk at ₹70 per litre; 2 pieces KitKat ₹160 total'
const captureCopy = {
  sample,
  prompt: 'Say the quantity, item, and price. Specify “each”, “per kg”, or “total”. Pause between items, or separate typed lines with semicolons.',
}
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const money = (paise: number) => currency.format(paise / 100)
const date = (bill: BillSummary) => new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: bill.timezone,
}).format(new Date(bill.created_at))

type Draft = BillDraftLine & { key: number }
const blank: BillDraftLine = { item: '', quantity: '', unit: 'pc', price: '', price_kind: null }
let nextKey = 0
const editable = (line: BillDraftLine): Draft => ({ ...line, key: nextKey++ })

// Convert validated decimals to scaled integers to match the backend's paise rounding.
function scaled(value: string, places: number, maxWholeDigits: number) {
  if (!new RegExp(`^(?:\\d{1,${maxWholeDigits}}(?:\\.\\d{1,${places}})?|\\.\\d{1,${places}})$`).test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 10 ** places + Number(fraction.padEnd(places, '0'))
}

function lineTotal(line: Draft) {
  const quantity = scaled(line.quantity, 3, 4)
  const price = scaled(line.price, 2, 8)
  if (!quantity || price === null || !line.price_kind || !line.item.trim() || !line.unit.trim()) return null
  if (line.price_kind === 'line') return price
  return Number((BigInt(quantity) * BigInt(price) + 500n) / 1000n)
}

function Receipt({ bill, demo, reload }: { bill: Bill; demo: boolean; reload: () => void }) {
  const [message, setMessage] = useState('')
  const [refundAmount, setRefundAmount] = useState('')
  const [refundReason, setRefundReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [refundKey, setRefundKey] = useState(() => crypto.randomUUID())

  async function execute(action: () => Promise<unknown>, success: string) {
    setBusy(true)
    setMessage('')
    try { await action(); setMessage(success) }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to finish this operation.') }
    finally { setBusy(false) }
  }

  async function pdf(share: boolean) {
    const response = await authenticatedFetch('/bills/' + bill.id + '/pdf')
    if (!response.ok) throw new Error('Could not retrieve this invoice.')
    const file = new File([await response.blob()], `kiraiva-invoice-${bill.id}.pdf`, { type: 'application/pdf' })
    if (share && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Kiraiva invoice' })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return <>
    <article className="billing-receipt">
      <header><h1>Kiraiva invoice</h1><p>Bill #{bill.id} · {date(bill)} · {bill.status}</p>
        <p>{bill.sandbox_paid ? 'Sandbox payment recorded' : bill.payment_status === 'cash' ? 'Cash recorded' : bill.payment_status === 'upi' ? 'UPI requested' : 'Unpaid'}</p></header>
      <table>
        <thead><tr><th scope="col">Item</th><th scope="col">Quantity</th><th scope="col">Price</th><th scope="col">Amount</th></tr></thead>
        <tbody>{bill.lines.map((line, index) => <tr key={index}>
          <td>{line.item}</td><td>{line.quantity} {line.unit}</td>
          <td>{money(line.price_paise)} {line.price_kind === 'unit' ? '/ ' + line.unit : 'total'}</td>
          <td>{money(line.total_paise)}</td>
        </tr>)}</tbody>
        <tfoot>
          {bill.discount_paise > 0 && <tr><th scope="row" colSpan={3}>Discount</th><td>{money(bill.discount_paise)}</td></tr>}
          {bill.tax_paise > 0 && <tr><th scope="row" colSpan={3}>Tax</th><td>{money(bill.tax_paise)}</td></tr>}
          {bill.rounding_paise !== 0 && <tr><th scope="row" colSpan={3}>Rounding</th><td>{money(bill.rounding_paise)}</td></tr>}
          <tr><th scope="row" colSpan={3}>Total (INR)</th><td>{money(bill.total_paise)}</td></tr>
        </tfoot>
      </table>
    </article>
    <div className="billing-actions billing-no-print">
      {bill.status === 'finalized' && <>
        <button className="button primary" type="button" disabled={busy} onClick={() => void execute(() => pdf(false), 'Invoice ready.')}>Download PDF</button>
        <button className="button secondary" type="button" disabled={busy} onClick={() => void execute(() => pdf(true), 'Use WhatsApp from the share menu, or attach the downloaded PDF.')}>Share PDF</button>
      </>}
      {bill.status === 'draft' && <a className="button primary" href={`#billing/${bill.id}/edit`}>Edit draft</a>}
      <a className="button secondary" href="#billing">Recent sales</a>
    </div>
    {message && <p className="billing-no-print" role="status">{message}</p>}
    {bill.status !== 'cancelled' && bill.collected_paise === 0 && <button className="button secondary billing-no-print"
      disabled={busy} type="button" onClick={() => {
        if (window.confirm('Cancel this invoice?')) void execute(async () => { await api.cancelBill(bill.id); reload() }, 'Invoice cancelled.')
      }}>Cancel invoice</button>}
    {demo && bill.status === 'finalized' && bill.collected_paise === 0 && bill.total_paise > 0 &&
      <button className="button secondary billing-no-print" type="button" disabled={busy} onClick={() => {
        if (window.confirm('Record a simulated payment for this demo invoice?'))
          void execute(async () => { await api.sandbox(bill.id, bill.total_paise); reload() }, 'Sandbox payment recorded.')
      }}>Simulate payment</button>}
    {bill.refunded_paise > 0 && <p className="muted">Refunded {money(bill.refunded_paise)}</p>}
    {bill.status === 'finalized' && bill.collected_paise > bill.refunded_paise &&
      <form className="form-stack billing-no-print" onSubmit={event => {
        event.preventDefault()
        const paise = scaled(refundAmount, 2, 8)
        if (!paise || !window.confirm('Record this refund?')) return
        void execute(async () => {
          await api.refund(bill.id, paise, refundReason, refundKey)
          setRefundAmount(''); setRefundReason(''); setRefundKey(crypto.randomUUID()); reload()
        }, 'Refund recorded.')
      }}>
        <label>Refund amount (INR)<input required type="number" min=".01" step=".01" max={(bill.collected_paise - bill.refunded_paise) / 100}
          value={refundAmount} onChange={event => setRefundAmount(event.target.value)} /></label>
        <label>Refund reason<input required maxLength={250} value={refundReason} onChange={event => setRefundReason(event.target.value)} /></label>
        <button className="button secondary" disabled={busy}>Confirm refund record</button>
      </form>}
  </>
}

function SavedBill({ id, language, demo, edit }: { id: number; language: Language; demo: boolean; edit: boolean }) {
  const load = useState(() => (signal: AbortSignal) => api.bill(id, signal))[0]
  const { data, error, retry } = useResource(load, 0)
  return error || !data ? <>
    <ResourceNotice language={language} error={error} retry={retry} />
    <a className="button secondary" href="#billing">Recent sales</a>
  </> : edit && data.status === 'draft' ? <NewBill language={language} draft={data} /> : <Receipt bill={data} demo={demo} reload={retry} />
}

function SalesHistory({ language }: { language: Language }) {
  const { data, error, retry } = useResource(api.bills, 0)
  return <section>
    <h1>Billing</h1>
    <div className="billing-actions"><a className="button primary" href="#billing/new">New bill</a></div>
    <h2>Recent sales</h2>
    {(error || !data) && <ResourceNotice language={language} error={error} retry={retry} />}
    {data?.length === 0 && <p className="empty-state">No saved bills yet.</p>}
    {data && data.length > 0 && <ul className="billing-history">
      {data.map(bill => <li key={bill.id}><a href={`#billing/${bill.id}`}>
        <span>Bill #{bill.id} · {bill.status}<small>{date(bill)}</small></span><strong>{money(bill.total_paise)}</strong>
      </a></li>)}
    </ul>}
  </section>
}

function NewBill({ language, draft }: { language: Language; draft?: Bill }) {
  const [requestId] = useState(() => draft?.request_id ?? globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2))
  const [input, setInput] = useState<NoteInput>(() => ({ client_note_id: requestId, transcript: '', language }))
  const [capture, setCapture] = useState(!draft)
  const [lines, setLines] = useState(() => draft ? draft.lines.map(line => editable({
    ...line, price: (line.price_paise / 100).toFixed(2),
  })) : [editable(blank)])
  const [mode, setMode] = useState<Mode>()
  const [payment, setPayment] = useState<Bill['payment_status']>(draft?.payment_status ?? 'unpaid')
  const [discount, setDiscount] = useState(draft ? (draft.discount_paise / 100).toFixed(2) : '')
  const [tax, setTax] = useState(draft ? (draft.tax_basis_points / 100).toFixed(2) : '')
  const [round, setRound] = useState(!!draft?.round_rupee)
  const [lastStatus, setLastStatus] = useState<'draft' | 'finalized'>('finalized')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const totals = lines.map(lineTotal)
  const subtotal = totals.reduce<number>((sum, total) => sum + (total ?? 0), 0)
  const discountPaise = scaled(discount || '0', 2, 7)
  const taxBasis = scaled(tax || '0', 2, 3)
  const base = subtotal - (discountPaise ?? 0)
  const taxPaise = Math.floor((base * (taxBasis ?? 0) + 5000) / 10000)
  const unrounded = base + taxPaise
  const ready = lines.length > 0 && totals.every(total => total !== null) &&
    discountPaise !== null && base >= 0 && taxBasis !== null && taxBasis <= 10000

  async function analyze(note: NoteInput) {
    setBusy(true)
    setError(false)
    setInput(note)
    try {
      const result = await api.extractBill(note)
      setMode(result.extraction_mode)
      setLines((result.lines.length ? result.lines : [blank]).map(editable))
      setCapture(false)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  async function save(status: 'draft' | 'finalized') {
    if (!ready || busy || discountPaise === null || taxBasis === null) return
    setLastStatus(status)
    setBusy(true)
    setSaveError(false)
    try {
      const bill = await api.saveBill(requestId, lines.map(({ key: _key, ...line }) => line), {
        status, payment_status: payment, discount_paise: discountPaise, tax_basis_points: taxBasis, round_rupee: round,
      })
      window.location.hash = 'billing/' + bill.id
    } catch {
      setSaveError(true)
    } finally {
      setBusy(false)
    }
  }

  function update(key: number, patch: Partial<BillDraftLine>) {
    setLines(current => current.map(line => line.key === key ? { ...line, ...patch } : line))
  }

  return <section>
    <h1>New bill</h1>
    <div className="billing-actions">
      <button className="button secondary" type="button" disabled={busy || saveError}
        onClick={() => { setError(false); setCapture(true) }}>Dictate or type a sale</button>
      <a className="button secondary" href="#billing">Recent sales</a>
    </div>
    {mode && <p className="muted">{mode === 'live_ai' ? 'Gemini suggestions' : 'Limited fallback suggestions'}</p>}
    <form onSubmit={event => { event.preventDefault(); void save(saveError ? lastStatus : 'finalized') }}>
      <fieldset className="billing-lines" disabled={busy || saveError}>
        <legend>Review bill</legend>
        {lines.map((line, index) => <fieldset className="billing-line form-stack" key={line.key}>
          <legend>Item {index + 1}</legend>
          <label>Item name<input value={line.item} required maxLength={160}
            onChange={event => update(line.key, { item: event.target.value })} /></label>
          <div className="billing-fields">
            <label>Quantity<input inputMode="decimal" value={line.quantity} required
              onChange={event => update(line.key, { quantity: event.target.value })} /></label>
            <label>Unit<input value={line.unit} required maxLength={32}
              onChange={event => update(line.key, { unit: event.target.value })} /></label>
            <label>Price type<select value={line.price_kind ?? ''} required
              onChange={event => update(line.key, { price_kind: event.target.value === 'unit' ? 'unit' : 'line' })}>
              <option value="" disabled>Choose price type</option><option value="unit">Per unit</option><option value="line">Line total</option>
            </select></label>
            <label>Price (₹)<input inputMode="decimal" value={line.price} required
              onChange={event => update(line.key, { price: event.target.value })} /></label>
          </div>
          <div className="billing-line-footer">
            <span>{totals[index] === null ? 'Check the quantity, unit, and price' : money(totals[index])}</span>
            <button className="button secondary" type="button" aria-label={`Remove item ${index + 1}`}
              onClick={() => setLines(current => current.filter(item => item.key !== line.key))}>Remove</button>
          </div>
        </fieldset>)}
        <button className="button secondary" type="button" disabled={lines.length >= 50}
          onClick={() => setLines(current => [...current, editable(blank)])}>Add item</button>
      </fieldset>
      <fieldset className="form-stack" disabled={busy || saveError}>
        <label>Payment<select value={payment} onChange={event => setPayment(event.target.value as typeof payment)}>
          <option value="unpaid">Unpaid</option><option value="cash">Cash received</option><option value="upi">UPI requested</option>
        </select></label>
        <label>Discount (INR)<input type="number" min="0" step=".01" value={discount} onChange={event => setDiscount(event.target.value)} /></label>
        <label>Configured tax (%)<input type="number" min="0" max="100" step=".01" value={tax} onChange={event => setTax(event.target.value)} /></label>
        <label><input type="checkbox" checked={round} onChange={event => setRound(event.target.checked)} /> Round to the nearest rupee</label>
      </fieldset>
      <p className="billing-total">Total <strong>{ready ? money(round ? Math.floor((unrounded + 50) / 100) * 100 : unrounded) : '—'}</strong></p>
      {saveError && <p className="alert" role="alert">The save could not be confirmed. Retry to check for an existing bill and finish saving.</p>}
      <button className="button primary" type="submit" disabled={!ready || busy}>{busy ? 'Working…' : saveError ? 'Retry save' : 'Approve and finalize'}</button>
      {!saveError && <button className="button secondary" type="button" disabled={!ready || busy} onClick={() => void save('draft')}>Save draft</button>}
    </form>
    {capture && <MicModal language={language} input={input} billing={captureCopy}
      busy={busy} error={error} onAnalyze={note => void analyze(note)} onClose={() => setCapture(false)} />}
  </section>
}

export function BillingPage({ route, language, demo }: { route: string; language: Language; demo: boolean }) {
  if (route === '#billing/new') return <NewBill language={language} />
  const id = Number(route.split('/')[1])
  return id ? <SavedBill id={id} language={language} demo={demo} edit={route.endsWith('/edit')} /> : <SalesHistory language={language} />
}
