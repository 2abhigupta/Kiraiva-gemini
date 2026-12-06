import { useCallback, useState } from 'react'
import { CalendarClock, Check, ClipboardCheck, MessageCircle } from 'lucide-react'
import { api } from '../api/client'
import { useResource } from '../api/useResource'
import { Modal } from '../components/Modal'
import { ResourceNotice } from '../components/ResourceNotice'
import { WhatsAppModal } from '../components/WhatsAppModal'
import { copy, formatDate, textFor } from '../i18n/strings'
import type { CopyKey } from '../i18n/strings'
import type { Language, PromiseGroup, PromiseRecord } from '../types'

const groups = ['due_today', 'upcoming', 'overdue', 'completed'] as const
type Patch = Parameters<typeof api.updatePromise>[1]

function promiseItem(item: PromiseRecord) {
  return [item.quantity, item.unit, item.product_name].filter(part => part !== null).join(' ')
}

function RescheduleModal({ language, item, busy, failed, onSave, onClose }: {
  language: Language
  item: PromiseRecord
  busy: boolean
  failed: boolean
  onSave: (patch: Patch) => void
  onClose: () => void
}) {
  const t = copy[language]
  const [day, setDay] = useState(item.due_date ?? '')
  const [reminder, setReminder] = useState(item.reminder_time ?? item.suggested_reminder_time)
  const [quantity, setQuantity] = useState(item.quantity?.toString() ?? '')
  const [unit, setUnit] = useState(item.unit ?? '')
  return <Modal title={t.reschedule} language={language} onClose={onClose} busy={busy}>
    <form onSubmit={event => {
      event.preventDefault()
      onSave({ due_date: day || null, reminder_time: reminder || null, quantity: quantity ? Number(quantity) : null, unit: unit.trim() || null })
    }}>
      <fieldset className="field-grid" disabled={busy}>
        <label>{t.dueDate}<input type="date" value={day} onChange={event => setDay(event.target.value)} /></label>
        <label>{t.reminder}<input type="time" value={reminder} onChange={event => setReminder(event.target.value)} /></label>
        <label>{t.quantity}<input type="number" step="any" min="0.000001" max="1000000" value={quantity}
          onChange={event => setQuantity(event.target.value)} /></label>
        <label>{t.unit}<input maxLength={30} value={unit} onChange={event => setUnit(event.target.value)} /></label>
      </fieldset>
      {failed && <p className="alert" role="alert">{t.failed}</p>}
      <div className="modal-actions">
        <button className="button secondary" type="button" onClick={onClose} disabled={busy}>{t.cancel}</button>
        <button className="button primary" type="submit" disabled={busy}>{busy ? t.saving : t.save}</button>
      </div>
    </form>
  </Modal>
}

export function PromisesPage({ language, revision, onChanged }: {
  language: Language
  revision: number
  onChanged: (notice?: CopyKey) => void
}) {
  const t = copy[language]
  const [group, setGroup] = useState<PromiseGroup>('due_today')
  const [working, setWorking] = useState<number>()
  const [failed, setFailed] = useState(false)
  const [modal, setModal] = useState<{ kind: 'reschedule' | 'share' | 'cancel'; item: PromiseRecord }>()
  const load = useCallback((signal: AbortSignal) => api.promises(group, signal), [group])
  const state = useResource(load, revision)

  const show = (kind: 'reschedule' | 'share' | 'cancel', item: PromiseRecord) => {
    setFailed(false)
    setModal({ kind, item })
  }

  const update = async (item: PromiseRecord, patch: Patch) => {
    setWorking(item.id)
    setFailed(false)
    try {
      await api.updatePromise(item.id, patch)
      setModal(undefined)
      onChanged()
    } catch {
      setFailed(true)
    } finally {
      setWorking(undefined)
    }
  }

  return <>
    <div className="page-heading"><h1>{t.promiseMemory}</h1><p>{t.promisesIntro}</p></div>
    <div className="chips page-tabs" role="group" aria-label={t.promiseMemory}>
      {groups.map(filter => <button className="chip" type="button" key={filter} aria-pressed={group === filter}
        onClick={() => setGroup(filter)}>{t[filter]}</button>)}
    </div>
    {failed && !modal && <p className="alert" role="alert">{t.failed}</p>}
    {(!state.data || state.error) && <ResourceNotice language={language} error={state.error} retry={state.retry} />}
    {state.data?.length === 0 && <p className="empty-state">{t.promisesEmpty}</p>}
    <div className="record-list">
      {state.data?.map(item => <article className="record-card" key={item.id} aria-busy={working === item.id}>
        <div className="record-heading">
          <span className="preview-icon blue"><ClipboardCheck size={20} /></span>
          <div><h2>{item.customer_name}</h2><p>{promiseItem(item)}</p></div>
          <span className={'badge ' + (item.status === 'tentative' ? 'warn' : 'neutral')}>{t[item.status]}</span>
        </div>
        <dl className="record-details">
          <div><dt>{t.dueDate}</dt><dd className={item.group === 'overdue' ? 'overdue-text' : undefined}>
            {item.due_date ? formatDate(item.due_date, language) : t.noDate}{item.due_time ? ' · ' + item.due_time : ''}
          </dd></div>
          {item.reminder_time && <div><dt>{t.reminder}</dt><dd>{item.reminder_time}</dd></div>}
        </dl>
        {item.group !== 'completed' && <div className="inline-actions">
          {item.status !== 'reserved' && <button className="button secondary" type="button" disabled={working !== undefined}
            onClick={() => void update(item, { status: 'reserved' })}>{t.markReserved}</button>}
          <button className="button primary" type="button" disabled={working !== undefined}
            onClick={() => void update(item, { status: 'fulfilled' })}><Check size={17} />{t.markFulfilled}</button>
          <button className="button secondary" type="button" disabled={working !== undefined}
            onClick={() => show('reschedule', item)}><CalendarClock size={17} />{t.reschedule}</button>
          <button className="button secondary" type="button" disabled={working !== undefined}
            onClick={() => show('share', item)}><MessageCircle size={17} />{t.prepareWhatsApp}</button>
          <button className="button secondary text-danger" type="button" disabled={working !== undefined}
            onClick={() => show('cancel', item)}>{t.cancelPromise}</button>
        </div>}
      </article>)}
    </div>
    {modal?.kind === 'reschedule' && <RescheduleModal language={language} item={modal.item} failed={failed}
      busy={working !== undefined} onClose={() => setModal(undefined)} onSave={patch => void update(modal.item, patch)} />}
    {modal?.kind === 'share' && <WhatsAppModal language={language} title={t.prepareWhatsApp}
      message={textFor(language, 'messagePromise', {
        customer: modal.item.customer_name,
        item: promiseItem(modal.item),
        when: modal.item.due_date ? textFor(language, 'messagePromiseDate', { date: formatDate(modal.item.due_date, language) }) : '',
      })} onClose={() => setModal(undefined)} />}
    {modal?.kind === 'cancel' && <Modal language={language} title={t.cancelPromise} busy={working !== undefined} onClose={() => setModal(undefined)}>
      <p>{modal.item.customer_name} · {promiseItem(modal.item)}</p>
      {failed && <p className="alert" role="alert">{t.failed}</p>}
      <div className="modal-actions">
        <button className="button secondary" type="button" disabled={working !== undefined} onClick={() => setModal(undefined)}>{t.close}</button>
        <button className="button danger" type="button" disabled={working !== undefined}
          onClick={() => void update(modal.item, { status: 'cancelled' })}>{t.cancelPromise}</button>
      </div>
    </Modal>}
  </>
}
