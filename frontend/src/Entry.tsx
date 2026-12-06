import { initializeApp } from 'firebase/app'
import {
  browserLocalPersistence, createUserWithEmailAndPassword, initializeAuth, onIdTokenChanged,
  sendEmailVerification, signInAnonymously, signInWithEmailAndPassword, signOut,
} from 'firebase/auth'
import { useEffect, useState } from 'react'
import { App } from './App'
import { api, setTokenSource } from './api/client'

type Config = { auth_required: boolean; firebase_api_key: string; demo_enabled: boolean }

export function Entry() {
  const [config, setConfig] = useState<Config>()
  const [auth, setAuth] = useState<ReturnType<typeof initializeAuth>>()
  const [store, setStore] = useState<{ name: string; demo: boolean }>()
  const [busy, setBusy] = useState(true)
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  useEffect(() => {
    let dispose: (() => void) | undefined
    let cancelled = false
    void api.config().then(next => {
      if (cancelled) return
      setConfig(next)
      if (!next.auth_required) {
        void api.store().then(setStore).catch(() => setMessage('Unable to open the local demo.'))
          .finally(() => setBusy(false))
        return
      }
      const instance = initializeAuth(initializeApp({ apiKey: next.firebase_api_key }, 'kiraiva'), {
        persistence: browserLocalPersistence,
      })
      setAuth(instance)
      setTokenSource(() => instance.currentUser?.getIdToken() ?? Promise.resolve(undefined))
      dispose = onIdTokenChanged(instance, user => {
        if (!user) {
          setStore(undefined)
          setBusy(false)
          return
        }
        if (user.isAnonymous || user.emailVerified) {
          void api.store().then(setStore).catch((error: Error) => setMessage(error.message))
            .finally(() => setBusy(false))
        } else {
          setBusy(false)
        }
      })
    }).catch(() => { setMessage('Kiraiva could not connect. Refresh to try again.'); setBusy(false) })
    return () => { cancelled = true; dispose?.() }
  }, [])

  async function open(mode: 'demo' | 'login' | 'signup' | 'refresh') {
    if (!auth || busy) return
    setBusy(true)
    setMessage('')
    try {
      if (mode === 'demo') await signInAnonymously(auth)
      if (mode === 'login') await signInWithEmailAndPassword(auth, email, password)
      if (mode === 'signup') {
        const { user } = await createUserWithEmailAndPassword(auth, email, password)
        await sendEmailVerification(user)
        setMessage('Open the verification email, then choose Check verification.')
      }
      if (mode === 'refresh' && auth.currentUser) {
        await auth.currentUser.reload()
        await auth.currentUser.getIdToken(true)
        if (!auth.currentUser.emailVerified) setMessage('Your email still needs verification.')
      }
    } catch {
      setMessage('Unable to sign in. Check your details and try again.')
    } finally {
      setBusy(false)
    }
  }

  if (store) {
    return <App store={store} onSignOut={auth ? () => void signOut(auth) : undefined} />
  }
  return <main className="app-shell mx-auto min-h-screen max-w-md page-content">
    <h1>Kiraiva</h1>
    <p>Don’t change how India does business. Give its conversations a memory.</p>
    {message && <p role="status">{message}</p>}
    {auth && <form className="form-stack" onSubmit={event => { event.preventDefault(); void open('login') }}>
      <label>Email<input type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required /></label>
      <label>Password<input type="password" autoComplete="current-password" minLength={6} value={password} onChange={event => setPassword(event.target.value)} required /></label>
      <button className="button primary" disabled={busy}>Sign in</button>
      <button className="button secondary" type="button" disabled={busy || !email || password.length < 6} onClick={() => void open('signup')}>Create owner account</button>
      {auth.currentUser && !auth.currentUser.emailVerified && <button className="button secondary" type="button" disabled={busy} onClick={() => void open('refresh')}>Check verification</button>}
      {config?.demo_enabled && <button className="button secondary" type="button" disabled={busy} onClick={() => void open('demo')}>Explore Sharma Kirana Store</button>}
    </form>}
    {busy && <p role="status">Connecting to Kiraiva…</p>}
  </main>
}
