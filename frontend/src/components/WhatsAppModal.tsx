import { useRef, useState } from 'react'
import { Check, Clipboard, MessageCircle, Send } from 'lucide-react'
import { api } from '../api/client'
import { copy } from '../i18n/strings'
import type { Language } from '../types'
import { Modal } from './Modal'

export function WhatsAppModal({ language, title, message, onClose, onConfirmSent, busy, error }: {
  language: Language
  title: string
  message: string
  onClose: () => void
  onConfirmSent?: () => void
  busy?: boolean
  error?: boolean
}) {
  const t = copy[language]
  const messageBox = useRef<HTMLTextAreaElement>(null)
  const [body, setBody] = useState(message)
  const [drafting, setDrafting] = useState(false)
  const [draftStatus, setDraftStatus] = useState('')

  async function refine() {
    const original = body
    setDrafting(true)
    setDraftStatus('')
    try {
      const result = await api.draftMessage(original, language)
      setBody(result.draft)
      setDraftStatus(result.mode === 'live_ai' ? 'Gemini draft ready to review.' : 'Limited fallback. You can edit the draft.')
    } catch { setDraftStatus('Draft refinement is unavailable. Your text is available to edit.') }
    finally { setDrafting(false) }
  }
  const [status, setStatus] = useState<'copied' | 'copyFailed'>()

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(body)
      setStatus('copied')
    } catch {
      messageBox.current?.focus()
      messageBox.current?.select()
      setStatus('copyFailed')
    }
  }

  return <Modal title={title} language={language} onClose={onClose} busy={busy}>
    <label>{t.shareText}<textarea ref={messageBox} rows={6} value={body}
      disabled={busy || drafting} onChange={event => { setBody(event.target.value); setStatus(undefined) }} /></label>
    {draftStatus && <p role="status">{draftStatus}</p>}
    <button className="button secondary" type="button" disabled={busy || drafting || !body.trim() || body.length > 1500}
      onClick={() => void refine()}>{drafting ? 'Refining…' : 'Refine draft with Gemini'}</button>
    {status && <p className="share-status" role="status">{t[status]}</p>}
    <div className="modal-actions">
      <button className="button secondary" type="button" onClick={() => void copyMessage()} disabled={!body.trim() || busy}>
        {status === 'copied' ? <Check size={17} /> : <Clipboard size={17} />}{status === 'copied' ? t.copied : t.copy}
      </button>
      {!!onConfirmSent && <button className="button secondary" type="button" disabled={!body.trim() || busy} onClick={() => {
        const url = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }))
        const link = document.createElement('a')
        link.href = url
        link.download = 'kiraiva-order.txt'
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }}>Download order</button>}
      {body.trim() && <a className="button primary" href={'https://wa.me/?text=' + encodeURIComponent(body)}
        target="_blank" rel="noopener noreferrer"><MessageCircle size={18} />{t.openWhatsApp}</a>}
    </div>
    {onConfirmSent && <div className="explicit-send">
      {error && <p className="alert" role="alert">{t.failed}</p>}
      <button className="button secondary" type="button" onClick={onConfirmSent} disabled={busy}>
        <Send size={17} />{busy ? t.saving : t.confirmSent}
      </button>
    </div>}
  </Modal>
}
