import { ClipboardList, House, Mic, PackageSearch, ShoppingBasket } from 'lucide-react'
import { copy } from '../i18n/strings'
import type { Language, Page } from '../types'

interface Props {
  page: Page
  language: Language
  onNavigate: (page: Page) => void
  onSpeak: () => void
}

export function BottomNav({ page, language, onNavigate, onSpeak }: Props) {
  const t = copy[language]
  const tab = (name: 'home' | 'shadow' | 'promises' | 'restock', Icon: typeof House) => (
    <button type="button" className="nav-tab" aria-current={page === name ? 'page' : undefined} onClick={() => onNavigate(name)}>
      <span className="nav-icon"><Icon size={20} /></span>
      <span>{t[name]}</span>
    </button>
  )
  return (
    <nav className="bottom-nav">
      {tab('home', House)}
      {tab('shadow', PackageSearch)}
      <button type="button" className="nav-tab nav-speak" onClick={onSpeak}>
        <span className="nav-mic"><Mic size={23} /></span>
        <span>{t.speak}</span>
      </button>
      {tab('promises', ClipboardList)}
      {tab('restock', ShoppingBasket)}
    </nav>
  )
}
