import { useState } from 'react'
import { AlertCircle, Check, ClipboardCheck, PackageSearch, Plus, Trash2 } from 'lucide-react'
import { copy, textFor } from '../i18n/strings'
import type { Demo } from '../i18n/strings'
import type { DemandIntent, Extraction, Intent, Language, PromiseIntent } from '../types'
import { Modal } from './Modal'

const demand: DemandIntent = {
  type: 'unmet_demand', product_name: '', reason: 'out_of_stock', customer_count: 1,
  requested_quantity: null, requested_unit: null, substitute_accepted: null, missed_count: null, occurred_on: null,
}
const promise: PromiseIntent = {
  type: 'customer_promise', product_name: '', customer_name: '', quantity: null, unit: null, due_date: null,
  due_time: null, suggested_reminder_time: '07:00', reminder_time: null, status: 'pending',
}
const statuses = ['pending', 'tentative', 'reserved', 'fulfilled', 'cancelled'] as const
const numberOrNull = (value: string) => value ? Number(value) : null

interface Props {
  language: Language
  extraction: Extraction
  demo?: Demo
  editing?: boolean
  busy: boolean
  error: boolean
  onSave: (intents: Intent[], ownerAdded: number[]) => void
  onAgain: () => void
  onClose: () => void
}

export function ConfirmModal({ language, extraction, demo, editing, busy, error, onSave, onAgain, onClose }: Props) {
  const [cards, setCards] = useState(() => extraction.intents.map((intent, id) => ({
    id, intent: !editing && intent.type === 'customer_promise' && intent.due_date && intent.reminder_time === null
      ? { ...intent, reminder_time: intent.suggested_reminder_time } : intent,
  })))
  const [nextId, setNextId] = useState(extraction.intents.length)
  const t = copy[language]
  const add = (intent: Intent) => {
    setCards(current => [...current, { id: nextId, intent }])
    setNextId(nextId + 1)
  }
  const change = (id: number, fields: Partial<DemandIntent> | Partial<PromiseIntent>) =>
    setCards(current => current.map(card => card.id === id ? { ...card, intent: { ...card.intent, ...fields } as Intent } : card))
  const noAction = !cards.length
  return (
    <Modal title={t.reviewTitle} language={language} onClose={onClose} busy={busy}>
      <div className="review-source">
        {(demo || !editing) && <span className="badge">{t[extraction.extraction_mode]}</span>}
        <p><strong>{t.original}</strong></p>
        <blockquote>{extraction.transcript}</blockquote>
      </div>
      <form onSubmit={event => {
        event.preventDefault()
        if (!busy) onSave(cards.map(card => card.intent),
          cards.flatMap((card, index) => card.id >= extraction.intents.length ? [index] : []))
      }}>
        <div className="review-cards">
          {noAction && <div className="clarification"><AlertCircle size={19} /><div><strong>{t.needsClarification}</strong><p>{t.no_action}</p></div></div>}
          {cards.map(({ id, intent }) => (
            <section className={'intent-card ' + (intent.type === 'unmet_demand' ? 'demand-card' : 'promise-card')} key={id}>
              <header>
                <h3>{intent.type === 'unmet_demand' ? <><PackageSearch size={19} />{t.shadow}</> : <><ClipboardCheck size={19} />{t.promiseMemory}</>}</h3>
                <button className="icon-button" type="button" title={t.deleteCard} aria-label={t.deleteCard} disabled={busy}
                  onClick={() => setCards(current => current.filter(card => card.id !== id))}><Trash2 size={17} /></button>
              </header>
              <fieldset className="field-grid" disabled={busy}>
                <label className="field-full">{t.product}
                  <input required maxLength={120} value={intent.product_name} onChange={event => change(id, { product_name: event.target.value })} />
                </label>
                {intent.type === 'unmet_demand' ? (
                  <>
                    <label>{t.reason}<select value={intent.reason} onChange={event => change(id, { reason: event.target.value as DemandIntent['reason'] })}>
                      <option value="out_of_stock">{t.out_of_stock}</option><option value="never_carried">{t.never_carried}</option>
                    </select></label>
                    <label>{t.requestCount}<input type="number" required min="1" max="1000000" value={intent.customer_count || ''}
                      onChange={event => change(id, { customer_count: Number(event.target.value) })} /></label>
                    <label>{t.requestedQty}<input type="number" min="0.000001" max="1000000" step="any" inputMode="decimal" value={intent.requested_quantity ?? ''}
                      onChange={event => change(id, { requested_quantity: numberOrNull(event.target.value) })} /></label>
                    <label>{t.unit}<input maxLength={30} value={intent.requested_unit ?? ''}
                      onChange={event => change(id, { requested_unit: event.target.value || null })} /></label>
                    <label>{t.substitute}<input maxLength={120} value={intent.substitute_accepted ?? ''}
                      onChange={event => change(id, { substitute_accepted: event.target.value || null })} /></label>
                    <label>{t.missed}<input type="number" min="0" max={intent.customer_count} value={intent.missed_count ?? ''}
                      onChange={event => change(id, { missed_count: numberOrNull(event.target.value) })} /></label>
                    <label className="field-full">{t.occurred}<input type="date" value={intent.occurred_on ?? ''}
                      onChange={event => change(id, { occurred_on: event.target.value || null })} /></label>
                  </>
                ) : (
                  <>
                    <label className="field-full">{t.customer}<input required maxLength={120} value={intent.customer_name}
                      onChange={event => change(id, { customer_name: event.target.value })} /></label>
                    <label>{t.quantity}<input type="number" min="0.000001" max="1000000" step="any" inputMode="decimal" value={intent.quantity ?? ''}
                      onChange={event => change(id, { quantity: numberOrNull(event.target.value) })} /></label>
                    <label>{t.unit}<input maxLength={30} value={intent.unit ?? ''} onChange={event => change(id, { unit: event.target.value || null })} /></label>
                    <label>{t.dueDate}<input type="date" value={intent.due_date ?? ''} onChange={event => change(id, { due_date: event.target.value || null })} /></label>
                    <label>{t.dueTime}<input type="time" value={intent.due_time ?? ''} onChange={event => change(id, { due_time: event.target.value || null })} /></label>
                    <label>{t.reminder}<input type="time" value={intent.reminder_time ?? ''}
                      onChange={event => change(id, { reminder_time: event.target.value || null })} />
                      {intent.reminder_time === intent.suggested_reminder_time && <small>{textFor(language, 'suggested', { time: intent.suggested_reminder_time })}</small>}
                    </label>
                    <label>{t.status}<select value={intent.status} onChange={event => change(id, { status: event.target.value as PromiseIntent['status'] })}>
                      {statuses.map(status => <option key={status} value={status}>{t[status]}</option>)}
                    </select></label>
                    {(intent.due_date === null || intent.quantity === null) && (
                      <div className="clarification field-full">
                        <AlertCircle size={18} /><div><strong>{t.needsClarification}</strong>
                          {intent.due_date === null && <p>{t.missing_due_date}</p>}
                          {intent.quantity === null && <p>{t.missing_quantity}</p>}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </fieldset>
            </section>
          ))}
        </div>
        <div className="inline-actions">
          <button type="button" className="button secondary" disabled={busy || cards.length >= 100} onClick={() => add(demand)}><Plus size={16} />{t.addDemand}</button>
          <button type="button" className="button secondary" disabled={busy || cards.length >= 100} onClick={() => add(promise)}><Plus size={16} />{t.addPromise}</button>
        </div>
        {extraction.possible_duplicate && <p className="alert" role="status">An identical note was saved today. Confirm only if this is a separate event.</p>}
        {error && <p className="alert" role="alert">{t.failed}</p>}
        <div className="modal-actions">
          <button className="button secondary" type="button" disabled={busy} onClick={onAgain}>{editing ? t.extractAgain : t.changeNote}</button>
          <button className="button primary" type="submit" disabled={busy}><Check size={18} />{busy ? t.saving : editing ? t.saveEdit : t.confirmSave}</button>
        </div>
      </form>
    </Modal>
  )
}
