import { useState } from 'react'
import { ClipboardCheck, FileAudio, PackageSearch, PenLine, Trash2 } from 'lucide-react'
import { api } from '../api/client'
import { useResource } from '../api/useResource'
import { Modal } from '../components/Modal'
import { ResourceNotice } from '../components/ResourceNotice'
import { copy, formatDate, textFor } from '../i18n/strings'
import type { CopyKey } from '../i18n/strings'
import type { Language, Note } from '../types'

export function HistoryPage({ language, revision, onEdit, onChanged }: {
  language: Language
  revision: number
  onEdit: (note: Note) => void
  onChanged: (notice?: CopyKey) => void
}) {
  const t = copy[language]
  const state = useResource(api.notes, revision)
  const [target, setTarget] = useState<Note>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const remove = async () => {
    if (!target || busy) return
    setBusy(true)
    setFailed(false)
    try {
      await api.deleteNote(target.id)
      state.replaceData((state.data ?? []).filter(note => note.id !== target.id))
      setTarget(undefined)
      onChanged('deleted')
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return <>
    <div className="page-heading"><h1>{t.history}</h1><p>{t.historyIntro}</p></div>
    {(!state.data || state.error) && <ResourceNotice language={language} error={state.error} retry={state.retry} />}
    {state.data?.length === 0 && <p className="empty-state">{t.historyEmpty}</p>}
    <div className="record-list">
      {state.data?.map(note => <article className="record-card history-card" key={note.id}>
        <div className="history-date"><FileAudio size={17} /><time dateTime={note.created_at}>{formatDate(note.created_at, language, true)}</time></div>
        <p className="note-text">{note.transcript}</p>
        {note.actions.length > 0 ? <div className="linked-badges" aria-label={t.linkedActions}>
          {note.actions.map(action => <span className="badge neutral" key={action.type + action.id}>
            {action.type === 'unmet_demand'
              ? <><PackageSearch size={15} />{action.product_name} · {textFor(language, 'requests', { count: action.customer_count })}</>
              : <><ClipboardCheck size={15} />{action.customer_name} · {action.product_name} · {t[action.status]}</>}
          </span>)}
        </div> : <span className="badge neutral">{t.noActions}</span>}
        <div className="inline-actions">
          <button className="button secondary" type="button" onClick={() => onEdit(note)}><PenLine size={17} />{t.edit}</button>
          <button className="button secondary text-danger" type="button" onClick={() => {
            setTarget(note)
            setFailed(false)
          }}><Trash2 size={17} />{t.delete}</button>
        </div>
      </article>)}
    </div>
    {target && <Modal title={t.deleteNote} language={language} busy={busy} onClose={() => setTarget(undefined)}>
      <p>{t.deleteConfirm}</p>
      {failed && <p className="alert" role="alert">{t.failed}</p>}
      <div className="modal-actions">
        <button className="button secondary" type="button" disabled={busy} onClick={() => setTarget(undefined)}>{t.cancel}</button>
        <button className="button danger" type="button" disabled={busy} onClick={() => void remove()}>{t.delete}</button>
      </div>
    </Modal>}
  </>
}
