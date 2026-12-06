import { Activity, Banknote, ClipboardCheck, Lightbulb, Mic, PackageSearch, PenLine, ShoppingBasket, Sparkles } from 'lucide-react'
import { api } from '../api/client'
import { useResource } from '../api/useResource'
import { money } from './BusinessPages'
import { ResourceNotice } from '../components/ResourceNotice'
import { copy, formatDate, textFor } from '../i18n/strings'
import type { Language, Mode, Page } from '../types'

interface Props {
  language: Language
  revision: number
  mode?: Mode
  onSpeak: (type?: boolean) => void
  onNavigate: (page: Page) => void
}

const load = (signal: AbortSignal) => Promise.all([api.health(signal), api.dashboard(signal)])

export function HomePage({ language, revision, mode, onSpeak, onNavigate }: Props) {
  const t = copy[language]
  const state = useResource(load, revision)
  const dashboard = state.data?.[1]
  const displayedMode = mode ?? state.data?.[0].extraction_mode
  const stats = [
    { name: "Today's sales", value: dashboard && money(dashboard.today_sales_paise), Icon: Banknote, theme: 'blue' },
    { name: t.unmetToday, value: dashboard?.unmet_today, Icon: PackageSearch, theme: 'sage' },
    { name: t.highRestocks, value: dashboard?.high_priority_restocks, Icon: ShoppingBasket, theme: 'amber' },
    { name: t.pendingPromises, value: dashboard?.pending_promises, Icon: ClipboardCheck, theme: 'blue' },
  ]

  return <>
    <div className="home-heading">
      <h1>{t.greeting}</h1>
      <p>{t.homeIntro}</p>
      {displayedMode && <span className="badge mode-badge"><Activity size={14} /> {t[displayedMode]}</span>}
    </div>
    <div className="stats-grid">
      {stats.map(({ name, value, Icon, theme }) => (
        <div className="stat-card" key={name}>
          <span className={'stat-icon ' + theme}><Icon size={17} /></span>
          <strong>{value ?? '—'}</strong>
          <span>{name}</span>
        </div>
      ))}
    </div>
    <div className="billing-actions">
      <a className="button primary" href="#billing/new">New bill</a>
      <a className="button secondary" href="#billing">Billing history</a>
    </div>
    <section className="voice-hero">
      <div className="hero-beacon" aria-hidden="true"><Mic size={28} /></div>
      <h2>{t.hero}</h2>
      <p>{t.heroText}</p>
      <div className="hero-actions">
        <button className="button hero-primary" type="button" onClick={() => onSpeak()}><Mic size={18} />{t.startNote}</button>
        <button className="button hero-secondary" type="button" onClick={() => onSpeak(true)}><PenLine size={16} />{t.typeNote}</button>
      </div>
    </section>
    {(!dashboard || state.error) && <ResourceNotice language={language} error={state.error} retry={state.retry} />}
    {!!dashboard?.reminders_due && <a className="alert" href="#promises">{dashboard.reminders_due} reminders due</a>}
    {dashboard && <>
      <section className="preview-section">
        <header className="section-heading"><h2>{t.shadow}</h2><button className="text-button" type="button" onClick={() => onNavigate('shadow')}>{t.viewAll}</button></header>
        <div className="preview-list">
          {dashboard.shadow_shelf_preview.length === 0 && <p className="empty-state">{t.shelfEmpty}</p>}
          {dashboard.shadow_shelf_preview.map(item => <div className="preview-row" key={item.id}>
            <span className="preview-icon sage"><PackageSearch size={21} /></span>
            <div><strong>{item.product_name}</strong><p>{t[item.reason]}</p></div>
            <span className={'badge priority-' + item.priority}>{textFor(language, 'requests', { count: item.customer_count })}</span>
          </div>)}
        </div>
      </section>
      <section className="preview-section">
        <header className="section-heading"><h2>{t.promiseMemory}</h2><button className="text-button" type="button" onClick={() => onNavigate('promises')}>{t.viewAll}</button></header>
        <div className="preview-list">
          {dashboard.promises_preview.length === 0 && <p className="empty-state">{t.promisesEmpty}</p>}
          {dashboard.promises_preview.map(item => <div className="preview-row" key={item.id}>
            <span className="preview-icon blue"><ClipboardCheck size={21} /></span>
            <div><strong>{item.customer_name}</strong><p>{[item.quantity, item.unit, item.product_name].filter(part => part !== null).join(' ')}</p></div>
            <span className={'badge ' + (item.group === 'overdue' ? 'overdue' : 'neutral')}>{item.due_date ? formatDate(item.due_date, language) : t.noDate}</span>
          </div>)}
        </div>
      </section>
      {dashboard.top_insights.length > 0 && <section className="insights">
        <h2><Lightbulb size={20} />{t.shopInsights}</h2>
        <ul>{dashboard.top_insights.map(insight => <li key={insight.code}>
          <Sparkles size={16} aria-hidden="true" />{textFor(language, insight.code, { product: insight.product_name, count: insight.count })}
        </li>)}</ul>
      </section>}
    </>}
  </>
}
