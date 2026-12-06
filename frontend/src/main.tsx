import { createRoot } from 'react-dom/client'
import { Entry } from './Entry'
import './styles.css'

createRoot(document.getElementById('root')!).render(<Entry />)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => undefined) })
}
