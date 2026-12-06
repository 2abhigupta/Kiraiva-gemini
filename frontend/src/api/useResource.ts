import { useEffect, useState } from 'react'

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, revision: number) {
  const [state, setState] = useState<{ data?: T; error: boolean }>({ error: false })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal).then(
      data => { if (!controller.signal.aborted) setState({ data, error: false }) },
      () => { if (!controller.signal.aborted) setState(current => ({ ...current, error: true })) },
    )
    return () => controller.abort()
  }, [load, revision, attempt])

  return { ...state, replaceData: (data: T) => setState({ data, error: false }), retry: () => {
    setState(current => ({ ...current, error: false }))
    setAttempt(current => current + 1)
  } }
}
