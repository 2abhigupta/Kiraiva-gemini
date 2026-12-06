import { History, Languages, Play, Store } from 'lucide-react'
import { copy, languages } from '../i18n/strings'
import type { Language } from '../types'

interface Props {
  language: Language
  onLanguage: (language: Language) => void
  onDemo: () => void
  onHistory: () => void
  onHome: () => void
}

export function Header({ language, onLanguage, onDemo, onHistory, onHome }: Props) {
  const t = copy[language]
  return (
    <header className="app-header">
      <button className="brand" type="button" onClick={onHome} aria-label={'Kiraiva · ' + t.home}>
        <span className="brand-icon"><Store size={22} strokeWidth={2} /></span>
        <span>Kiraiva</span>
      </button>
      <div className="header-actions">
        <label className="language-control">
          <Languages size={16} aria-hidden="true" />
          <select aria-label={t.language} value={language} onChange={event => onLanguage(event.target.value as Language)}>
            {languages.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <button type="button" className="demo-button" onClick={onDemo}><Play size={15} />{t.demo}</button>
        <button type="button" className="icon-button header-history" title={t.history} aria-label={t.history} onClick={onHistory}><History size={22} /></button>
      </div>
    </header>
  )
}
