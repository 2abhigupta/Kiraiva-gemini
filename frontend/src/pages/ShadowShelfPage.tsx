import { useCallback, useState } from 'react'
import { Check, PackageSearch, Search, ShoppingBasket } from 'lucide-react'
import { api } from '../api/client'
import { useResource } from '../api/useResource'
import { ResourceNotice } from '../components/ResourceNotice'
import { copy, textFor } from '../i18n/strings'
import type { CopyKey } from '../i18n/strings'
import type { Language, Reason, ShelfItem, Timeframe } from '../types'

const reasons = ['', 'out_of_stock', 'never_carried'] as const
const timeframes = ['all', 'today', 'week', 'month'] as const

export function ShadowShelfPage({ language, revision, onChanged }: {
  language: Language
  revision: number
  onChanged: (notice?: CopyKey) => void
}) {
  const t = copy[language]
  const [search, setSearch] = useState('')
  const [reason, setReason] = useState<Reason | ''>('')
  const [timeframe, setTimeframe] = useState<Timeframe>('all')
  const [working, setWorking] = useState<number>()
  const [failed, setFailed] = useState(false)
  const load = useCallback((signal: AbortSignal) => api.shadowShelf({ search, reason, timeframe }, signal), [search, reason, timeframe])
  const state = useResource(load, revision)

  const update = async (item: ShelfItem, restocked: boolean) => {
    setWorking(item.id)
    setFailed(false)
    try {
      if (restocked) await api.markRestocked(item.id)
      else await api.toggleRestock(item.id)
      onChanged(restocked ? 'restockedNotice' : undefined)
    } catch {
      setFailed(true)
    } finally {
      setWorking(undefined)
    }
  }

  return <>
    <div className="page-heading"><h1>{t.shadow}</h1><p>{t.shelfIntro}</p></div>
    <label className="search-field"><Search size={19} />
      <input type="search" value={search} placeholder={t.search} aria-label={t.search}
        onChange={event => setSearch(event.target.value)} />
    </label>
    <div className="filters">
      <div className="chips" role="group" aria-label={t.reason}>
        {reasons.map(filter => <button key={filter} className="chip" type="button" aria-pressed={reason === filter}
          onClick={() => setReason(filter)}>{filter ? t[filter] : t.all}</button>)}
      </div>
      <div className="chips" role="group" aria-label={t.occurred}>
        {timeframes.map(filter => <button key={filter} className="chip" type="button" aria-pressed={timeframe === filter}
          onClick={() => setTimeframe(filter)}>{filter === 'all' ? t.all : t[filter]}</button>)}
      </div>
    </div>
    <p className="priority-rules">{t.priorityRules}</p>
    {failed && <p className="alert" role="alert">{t.failed}</p>}
    {(!state.data || state.error) && <ResourceNotice language={language} error={state.error} retry={state.retry} />}
    {state.data?.length === 0 && <p className="empty-state">{t.shelfEmpty}</p>}
    <div className="record-list">
      {state.data?.map(item => <article className="record-card" key={item.id} aria-busy={working === item.id}>
        <div className="record-heading">
          <span className="preview-icon sage"><PackageSearch size={20} /></span>
          <div><h2>{item.product_name}</h2><p className="muted">{t[item.reason]}</p></div>
          {(item.customer_count > 0 || item.active_customer_count === 0) && <span className={'badge priority-' + item.priority}>{t[item.priority]}</span>}
        </div>
        <div className="record-metrics">
          <strong>{textFor(language, 'requests', { count: item.customer_count })}</strong>
          <span>{textFor(language, 'historical', { count: item.historical_customer_count })}</span>
        </div>
        <dl className="record-details">
          {item.requested_quantities.length > 0 && <div><dt>{t.requestedQty}</dt><dd>{item.requested_quantities.map(qty =>
            [qty.quantity, qty.unit].filter(value => value !== null).join(' ')).join(' · ')}</dd></div>}
          {item.substitutes.length > 0 && <div><dt>{t.substitute}</dt><dd>{item.substitutes.join(' · ')}</dd></div>}
          {item.missed_count !== null && <div><dt>{t.missed}</dt><dd>{item.missed_count}</dd></div>}
        </dl>
        {item.active_customer_count > 0 && <div className="inline-actions">
          <button className={'button ' + (item.restock_id ? 'secondary' : 'primary')} type="button" disabled={working !== undefined}
            onClick={() => void update(item, false)}><ShoppingBasket size={18} />{item.restock_id ? t.removeRestock : t.addRestock}</button>
          <button className="button secondary" type="button" disabled={working !== undefined}
            onClick={() => void update(item, true)}><Check size={18} />{t.markRestocked}</button>
        </div>}
      </article>)}
    </div>
  </>
}
