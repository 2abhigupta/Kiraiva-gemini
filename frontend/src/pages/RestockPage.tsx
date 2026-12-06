import { useState } from 'react'
import { ClipboardCheck, ShoppingBasket } from 'lucide-react'
import { api } from '../api/client'
import { useResource } from '../api/useResource'
import { ResourceNotice } from '../components/ResourceNotice'
import { WhatsAppModal } from '../components/WhatsAppModal'
import { copy, formatDate, textFor } from '../i18n/strings'
import type { CopyKey } from '../i18n/strings'
import type { Language, RestockItem } from '../types'

interface Draft {
  quantity: string
  unit: string
  selected: boolean
}

const getDraft = (item: RestockItem): Draft => ({
  quantity: item.order_quantity?.toString() ?? '',
  unit: item.order_unit ?? '',
  selected: item.selected,
})

const validQuantity = (value: string) => Number(value) > 0 && Number(value) <= 1_000_000
const orderReady = (draft: Draft) => validQuantity(draft.quantity) && draft.unit.trim().length > 0

function ordered(item: RestockItem, draft: Draft) {
  return item.order_status === 'sent_confirmed'
    && (draft.quantity ? Number(draft.quantity) : null) === item.order_quantity
    && (draft.unit.trim() || null) === item.order_unit
}

export function RestockPage({ language, revision, onChanged }: {
  language: Language
  revision: number
  onChanged: (notice?: CopyKey) => void
}) {
  const t = copy[language]
  const state = useResource(api.restock, revision)
  const ideas = useResource(api.restockIdeas, revision)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [working, setWorking] = useState(false)
  const [failed, setFailed] = useState(false)
  const [order, setOrder] = useState<{ ids: number[]; message: string }>()
  const rows = (state.data ?? []).map(item => ({ item, draft: drafts[item.id] ?? getDraft(item) }))
  const selected = rows.filter(({ item, draft }) => draft.selected && !ordered(item, draft))
  const ready = selected.length > 0 && selected.every(({ draft }) => orderReady(draft))

  const change = (item: RestockItem, values: Partial<Draft>) => {
    setDrafts(current => ({ ...current, [item.id]: { ...(current[item.id] ?? getDraft(item)), ...values } }))
  }

  async function persist(ids: number[]) {
    const successful: RestockItem[] = []
    for (const id of ids) {
      const draft = drafts[id]
      try {
        successful.push(await api.updateRestock(id, {
          order_quantity: validQuantity(draft.quantity) ? Number(draft.quantity) : null,
          order_unit: draft.unit.trim() || null,
          selected: draft.selected,
        }))
      } catch { break }
    }
    if (successful.length) {
      const items = new Map(successful.map(item => [item.id, item]))
      state.replaceData((state.data ?? []).map(item => items.get(item.id) ?? item))
      setDrafts(current => Object.fromEntries(Object.entries(current).filter(([id]) => !items.has(Number(id)))))
      onChanged()
    }
    return successful.length === ids.length
  }

  const saveItem = async (id: number) => {
    setWorking(true)
    setFailed(false)
    try {
      setFailed(!await persist([id]))
    } finally {
      setWorking(false)
    }
  }

  const makeOrder = async () => {
    if (!ready || working) return
    setWorking(true)
    setFailed(false)
    try {
      const unsaved = rows.filter(({ item }) => drafts[item.id])
        .map(({ item }) => item.id)
      if (!await persist(unsaved)) {
        setFailed(true)
        return
      }
      const lines = selected.map(({ item, draft }) => textFor(language, 'orderLine', {
        product: item.product_name, quantity: Number(draft.quantity), unit: draft.unit.trim(),
      }))
      setOrder({ ids: selected.map(({ item }) => item.id), message: [t.orderMessage, '', ...lines].join('\n') })
    } finally {
      setWorking(false)
    }
  }

  const confirmSent = async () => {
    if (!order || working) return
    setWorking(true)
    setFailed(false)
    try {
      const result = await api.confirmOrder(order.ids)
      state.replaceData(result.items)
      setOrder(undefined)
      onChanged('orderSaved')
    } catch {
      setFailed(true)
    } finally {
      setWorking(false)
    }
  }

  return <>
    <div className="page-heading"><h1>{t.restockTitle}</h1><p>{t.restockIntro}</p></div>
    {failed && !order && <p className="alert" role="alert">{t.failed}</p>}
    {(!state.data || state.error) && <ResourceNotice language={language} error={state.error} retry={state.retry} />}
    {state.data?.length === 0 && <p className="empty-state">{t.restockEmpty}</p>}
    {!!ideas.data?.length && <section className="business-card">
      <h2>Suggested products</h2>
      {ideas.data.map(item => <div key={item.id} className="billing-actions">
        <span>{item.product_name} · {item.customer_count} requests</span>
        <button className="button secondary" type="button" disabled={working} onClick={() => {
          setWorking(true)
          void api.toggleRestock(item.id).then(() => onChanged()).catch(() => setFailed(true))
            .finally(() => setWorking(false))
        }}>Add to draft</button>
      </div>)}
    </section>}
    <div className="record-list">
      {rows.map(({ item, draft }) => {
        const sent = ordered(item, draft)
        const recommendation = item.evidence.candidates.find(candidate => candidate.quantity > 0)
        return <article className="record-card" key={item.id}>
          {recommendation && <div className="business-card">
            <strong>Suggested order {recommendation.quantity} {recommendation.unit}</strong>
            <p>{recommendation.demand_units} units requested · {recommendation.promise_units} reserved · {recommendation.recent_sales_units} sold in seven days · {recommendation.on_hand ?? 'Unknown'} on hand</p>
            <small>Demand records {item.evidence.demand_record_ids.join(', ')} · Invoice records {item.evidence.invoice_ids.join(', ') || 'None'}</small>
            <button className="button secondary" type="button" disabled={working} onClick={() => change(item, {
              quantity: String(recommendation.quantity), unit: recommendation.unit,
            })}>Use suggested quantity</button>
          </div>}
          <div className="record-heading">
            <span className="preview-icon amber"><ShoppingBasket size={20} /></span>
            <div><h2>{item.product_name}</h2><p className="muted">{textFor(language, 'requests', { count: item.customer_count })}</p></div>
            <span className={'badge priority-' + item.priority}>{t[item.priority]}</span>
          </div>
          {item.linked_promises.length > 0 && <div className="linked-badges">
            {item.linked_promises.map(promise => <span className="badge neutral" key={promise.id}>
              <ClipboardCheck size={14} />{promise.customer_name} · {t[promise.group]}
            </span>)}
          </div>}
          {sent && <p className="sent-note"><span className="badge">{t.sent_confirmed}</span>
            {item.sent_at && <span>{textFor(language, 'sentAt', { date: formatDate(item.sent_at, language, true) })}</span>}
          </p>}
          <fieldset className="field-grid restock-fields" disabled={working}>
            <label>{t.orderQty}<input type="number" min="0.000001" max="1000000" inputMode="decimal" step="any"
              value={draft.quantity} onChange={event => change(item, { quantity: event.target.value })} /></label>
            <label>{t.orderUnit}<input value={draft.unit} maxLength={30}
              onChange={event => change(item, { unit: event.target.value })} /></label>
            <label className="check-label field-full">
              <input type="checkbox" checked={draft.selected} disabled={sent} onChange={event => change(item, { selected: event.target.checked })} />
              {textFor(language, 'includeItem', { product: item.product_name })}
            </label>
          </fieldset>
          {draft.selected && !sent && !orderReady(draft) && <span className="badge warn">{t.enterQty}</span>}
          {drafts[item.id] && <div className="inline-actions"><button className="button secondary" type="button"
            disabled={working || (!!draft.quantity && !validQuantity(draft.quantity))}
            onClick={() => void saveItem(item.id)}>{t.save}</button></div>}
        </article>
      })}
    </div>
    {rows.length > 0 && <div className="order-panel">
      <span>{textFor(language, 'selected', { count: selected.length })}</span>
      {selected.length > 0 && !ready && <p className="muted">{t.orderHint}</p>}
      <button className="button primary" type="button" disabled={!ready || working} onClick={() => void makeOrder()}>
        <ShoppingBasket size={18} />{working && !order ? t.saving : t.makeOrder}
      </button>
    </div>}
    {order && <WhatsAppModal title={t.makeOrder} language={language} message={order.message} error={failed} busy={working}
      onClose={() => { setOrder(undefined); setFailed(false) }} onConfirmSent={() => void confirmSent()} />}
  </>
}
