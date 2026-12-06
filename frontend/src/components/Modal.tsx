import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { copy } from '../i18n/strings'
import type { Language } from '../types'

interface ModalProps {
  title: string
  language: Language
  onClose: () => void
  children: ReactNode
  busy?: boolean
}

export function Modal({ title, language, onClose, children, busy }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    element?.querySelector<HTMLElement>('[data-dialog-autofocus]')?.focus()
    return () => element?.close()
  }, [])

  return (
    <dialog ref={dialog} className="modal" aria-labelledby={titleId} onCancel={event => {
      event.preventDefault()
      if (!busy) onClose()
    }} onClick={event => {
      if (event.target === event.currentTarget && !busy) onClose()
    }}>
      <section className="modal-content">
        <header className="modal-heading">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-button" aria-label={copy[language].close} disabled={busy} onClick={onClose}><X size={22} /></button>
        </header>
        {children}
      </section>
    </dialog>
  )
}
