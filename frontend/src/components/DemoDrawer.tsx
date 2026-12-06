import { FlaskConical, Mic, RotateCcw } from 'lucide-react'
import { copy, demos } from '../i18n/strings'
import type { Demo } from '../i18n/strings'
import type { Language } from '../types'
import { Modal } from './Modal'

export function DemoButtons({ language, onChoose, disabled }: {
  language: Language
  onChoose: (demo: Demo) => void
  disabled?: boolean
}) {
  return (
    <div className="demo-list">
      {demos.map(demo => (
        <button type="button" key={demo.key} disabled={disabled} className="demo-option" onClick={() => onChoose(demo)}>
          <span className="demo-option-icon"><Mic size={17} /></span>
          <span>{copy[language][demo.key]}</span>
        </button>
      ))}
    </div>
  )
}

export function DemoDrawer({ language, onChoose, onReset, onClose }: {
  language: Language
  onChoose: (demo: Demo) => void
  onReset: () => void
  onClose: () => void
}) {
  const t = copy[language]
  return (
    <Modal title={t.demoSimulation} language={language} onClose={onClose}>
      <p className="modal-intro"><FlaskConical size={18} /> {t.demoIntro}</p>
      <DemoButtons language={language} onChoose={onChoose} />
      <div className="modal-actions">
        <button className="button secondary" type="button" onClick={onReset}><RotateCcw size={17} />{t.resetDemo}</button>
      </div>
    </Modal>
  )
}
