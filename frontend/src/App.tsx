import { useEffect, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { api } from './api/client'
import { BottomNav } from './components/BottomNav'
import { ConfirmModal } from './components/ConfirmModal'
import { DemoDrawer } from './components/DemoDrawer'
import { Header } from './components/Header'
import { MicModal } from './components/MicModal'
import { Modal } from './components/Modal'
import { copy, languages } from './i18n/strings'
import type { CopyKey, Demo } from './i18n/strings'
import { HomePage } from './pages/HomePage'
import { AnalyticsPage, SettingsPage } from './pages/BusinessPages'
import { BillingPage } from './pages/BillingPage'
import { HistoryPage } from './pages/HistoryPage'
import { PromisesPage } from './pages/PromisesPage'
import { RestockPage } from './pages/RestockPage'
import { ShadowShelfPage } from './pages/ShadowShelfPage'
import type { Extraction, Intent, Language, Mode, Note, NoteInput, Page } from './types'

type Overlay =
  | { kind: 'demo' | 'reset' }
  | { kind: 'capture'; input: NoteInput; autoFocus?: boolean; noteId?: number }
  | { kind: 'review'; extraction: Extraction; demo?: Demo; noteId?: number }

const pages: Page[] = ['home', 'shadow', 'promises', 'restock', 'history', 'analytics', 'payments', 'settings']

function pageFromHash(): Page {
  if (/^#billing(?:\/(?:new|[0-9]+(?:\/edit)?))?$/.test(window.location.hash)) return 'billing'
  return pages.find(page => window.location.hash === '#' + page) ?? 'home'
}

function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem('kiraiva-language')
    return languages.find(language => language.value === saved)?.value ?? 'hinglish'
  } catch {
    return 'hinglish'
  }
}

export function App({ store, onSignOut }: { store?: { name: string; demo: boolean }; onSignOut?: () => void }) {
  const [page, setPage] = useState(pageFromHash)
  const [locationHash, setLocationHash] = useState(() => window.location.hash)
  const [language, setLanguage] = useState(initialLanguage)
  const [overlay, setOverlay] = useState<Overlay>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [revision, setRevision] = useState(0)
  const [notice, setNotice] = useState<CopyKey>()
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const check = () => setOnline(navigator.onLine)
    window.addEventListener('online', check)
    window.addEventListener('offline', check)
    return () => { window.removeEventListener('online', check); window.removeEventListener('offline', check) }
  }, [])
  const [mode, setMode] = useState<Mode>()
  const t = copy[language]

  useEffect(() => {
    const changed = () => {
      setPage(pageFromHash())
      setLocationHash(window.location.hash)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])

  useEffect(() => {
    document.documentElement.lang = language === 'hinglish' ? 'hi-Latn' : language
    try { localStorage.setItem('kiraiva-language', language) } catch { /* Session choice remains available. */ }
  }, [language])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(undefined), 4200)
    return () => window.clearTimeout(timer)
  }, [notice])

  const navigate = (next: Page) => {
    setPage(next)
    if (page !== next) window.location.hash = next
  }

  const close = () => {
    setOverlay(undefined)
    setError(false)
  }

  const newNote = (transcript = '', lang = language): NoteInput => ({
    client_note_id: globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2),
    transcript,
    language: lang,
  })

  const capture = (autoFocus = false) => {
    setError(false)
    setOverlay({ kind: 'capture', input: newNote(), autoFocus })
  }

  const changed = (message?: CopyKey) => {
    setRevision(value => value + 1)
    if (message) setNotice(message)
  }

  const analyze = async (input: NoteInput, demo?: Demo, noteId?: number) => {
    if (busy) return
    setBusy(true)
    setError(false)
    try {
      const extraction = await api.extract(input)
      setMode(extraction.extraction_mode)
      setOverlay({ kind: 'review', extraction, demo, noteId })
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  const chooseDemo = (demo: Demo) => {
    const input = newNote(demo.text, demo.language)
    setOverlay({ kind: 'capture', input })
    void analyze(input, demo)
  }

  const edit = (note: Note) => {
    setError(false)
    setOverlay({
      kind: 'review',
      noteId: note.id,
      extraction: {
        client_note_id: note.client_note_id, transcript: note.transcript, language: note.language,
        extraction_mode: mode ?? 'local_rule_engine', intents: note.intents, clarifications: [],
      },
    })
  }

  const save = async (extraction: Extraction, intents: Intent[], ownerAdded: number[], noteId?: number) => {
    if (busy) return
    setBusy(true)
    setError(false)
    try {
      const content = { transcript: extraction.transcript, language: extraction.language, intents }
      if (noteId !== undefined) await api.updateNote(noteId, content)
      else await api.commit({ ...content, client_note_id: extraction.client_note_id, approval_id: extraction.approval_id, owner_added: ownerAdded })
      close()
      changed('saved')
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    setBusy(true)
    setError(false)
    try {
      await api.resetDemo()
      close()
      changed('resetDone')
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return <div className="app-shell mx-auto min-h-screen max-w-md">
    <Header language={language} onLanguage={setLanguage} onDemo={() => setOverlay({ kind: 'demo' })}
      onHistory={() => navigate('history')} onHome={() => navigate('home')} />
    <main className="page-content">
      {!online && <p className="alert" role="status">Offline · Reconnect to sync or save.</p>}
      <nav className="business-links" aria-label="Business tools">
        <a href="#analytics">Revenue</a><a href="#payments">Payments</a><a href="#settings">Settings</a>
      </nav>
      {store && <p className="muted">{store.name}{store.demo && ' · Synthetic demo data'}</p>}
      {onSignOut && <button className="button secondary" type="button" onClick={onSignOut}>Sign out</button>}
      {page === 'home' && <HomePage language={language} revision={revision} mode={mode} onSpeak={capture} onNavigate={navigate} />}
      {page === 'billing' && <BillingPage key={locationHash} route={locationHash} language={language} demo={store?.demo ?? true} />}
      {page === 'analytics' && <AnalyticsPage language={language} />}
      {(page === 'payments' || page === 'settings') && <SettingsPage key={page} payments={page === 'payments'} />}
      {page === 'shadow' && <ShadowShelfPage language={language} revision={revision} onChanged={changed} />}
      {page === 'promises' && <PromisesPage language={language} revision={revision} onChanged={changed} />}
      {page === 'restock' && <RestockPage language={language} revision={revision} onChanged={changed} />}
      {page === 'history' && <HistoryPage language={language} revision={revision} onChanged={changed} onEdit={edit} />}
    </main>
    <BottomNav page={page} language={language} onNavigate={navigate} onSpeak={() => capture()} />
    {notice && <div className="toast" role="status"><CheckCircle2 size={21} />{t[notice]}</div>}
    {overlay?.kind === 'demo' && <DemoDrawer language={language} onChoose={chooseDemo}
      onReset={() => setOverlay({ kind: 'reset' })} onClose={close} />}
    {overlay?.kind === 'reset' && <Modal title={t.resetDemo} language={language} onClose={close} busy={busy}>
      <p>{t.resetConfirm}</p>
      {error && <p className="alert" role="alert">{t.failed}</p>}
      <div className="modal-actions">
        <button className="button secondary" type="button" onClick={close} disabled={busy}>{t.cancel}</button>
        <button className="button danger" type="button" onClick={() => void reset()} disabled={busy}>{busy ? t.saving : t.resetDemo}</button>
      </div>
    </Modal>}
    {overlay?.kind === 'capture' && <MicModal key={overlay.input.client_note_id} language={language} input={overlay.input}
      autoFocus={overlay.autoFocus} busy={busy} error={error}
      onAnalyze={(input, demo) => void analyze(input, demo, overlay.noteId)} onClose={close} />}
    {overlay?.kind === 'review' && <ConfirmModal language={language} extraction={overlay.extraction} demo={overlay.demo}
      editing={overlay.noteId !== undefined} busy={busy} error={error}
      onSave={(intents, ownerAdded) => void save(overlay.extraction, intents, ownerAdded, overlay.noteId)} onClose={close}
      onAgain={() => {
        const { client_note_id, transcript, language } = overlay.extraction
        setError(false)
        setOverlay({ kind: 'capture', input: { client_note_id, transcript, language }, autoFocus: true, noteId: overlay.noteId })
      }} />}
  </div>
}
