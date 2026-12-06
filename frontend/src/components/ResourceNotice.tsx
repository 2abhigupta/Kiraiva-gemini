import { copy } from '../i18n/strings'
import type { Language } from '../types'

export function ResourceNotice({ language, error, retry }: { language: Language; error: boolean; retry: () => void }) {
  const t = copy[language]
  if (error) return <div className="alert" role="alert">
    <p>{t.failed}</p><button className="button secondary" type="button" onClick={retry}>{t.retry}</button>
  </div>
  return <p className="empty-state" role="status">{t.loading}</p>
}
