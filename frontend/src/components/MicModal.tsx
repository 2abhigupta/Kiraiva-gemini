import { useEffect, useRef, useState } from 'react'
import { Mic, Square } from 'lucide-react'
import { api } from '../api/client'
import { copy, languages } from '../i18n/strings'
import type { Demo } from '../i18n/strings'
import type { Language, NoteInput } from '../types'
import { DemoButtons } from './DemoDrawer'
import { Modal } from './Modal'

interface SpeechResult {
  results: ArrayLike<ArrayLike<{ transcript: string }>>
}

interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: SpeechResult) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

interface SpeechWindow extends Window {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}

interface Props {
  language: Language
  input: NoteInput
  autoFocus?: boolean
  busy: boolean
  error: boolean
  billing?: { prompt: string; sample: string }
  onAnalyze: (input: NoteInput, demo?: Demo) => void
  onClose: () => void
}

export function MicModal({ language, input, autoFocus, busy, error, billing, onAnalyze, onClose }: Props) {
  const t = copy[language]
  const [transcript, setTranscript] = useState(input.transcript)
  const [noteLanguage, setNoteLanguage] = useState(input.language)
  const [listening, setListening] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [level, setLevel] = useState(0)
  const audioContext = useRef<AudioContext | null>(null)
  const waveformTimer = useRef<number | undefined>(undefined)
  const mounted = useRef(true)
  const requesting = useRef(false)
  const [micFailure, setMicFailure] = useState(false)
  const recognition = useRef<Recognition | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const speechWindow = window as SpeechWindow
  const SpeechRecognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition
  const canRecordAudio = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
  const canUseMic = canRecordAudio || !!SpeechRecognition

  useEffect(() => {
    if (!listening) return
    const started = Date.now()
    const timer = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - started) / 1000)
      setElapsed(seconds)
      if (seconds >= 30) {
        if (recorder.current?.state === 'recording') recorder.current.stop()
        recognition.current?.stop()
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [listening])

  function stopWaveform() {
    window.clearInterval(waveformTimer.current)
    void audioContext.current?.close()
    audioContext.current = null
  }

  useEffect(() => () => {
    mounted.current = false
    stopWaveform()
    const active = recognition.current
    if (active) {
      active.onend = active.onerror = null
      active.onresult = null
      active.abort()
    }
    if (recorder.current && recorder.current.state !== 'inactive') {
      recorder.current.onstop = null
      recorder.current.stop()
    }
    streamRef.current?.getTracks().forEach(track => track.stop())
  }, [])

  const blobToBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      resolve(result.includes(',') ? result.split(',')[1] : result)
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

  const startSpeechFallback = () => {
    if (!SpeechRecognition || recognition.current || busy) {
      setMicFailure(true)
      return
    }
    const active = new SpeechRecognition()
    const prior = transcript.trim()
    active.lang = languages.find(option => option.value === noteLanguage)?.speech ?? 'en-IN'
    active.continuous = true
    active.interimResults = true
    active.onresult = event => {
      const heard = Array.from(event.results, result => result[0].transcript.trim()).join(' ')
      setTranscript([prior, heard].filter(Boolean).join(' ').slice(0, 6000))
    }
    active.onerror = () => {
      setMicFailure(true)
      setListening(false)
      recognition.current = null
    }
    active.onend = () => {
      setListening(false)
      recognition.current = null
    }
    recognition.current = active
    setMicFailure(false)
    setElapsed(0)
    try {
      active.start()
      setListening(true)
    } catch {
      recognition.current = null
      setMicFailure(true)
    }
  }

  const start = async () => {
    if (listening || transcribing || busy || requesting.current) return
    if (!canRecordAudio) {
      startSpeechFallback()
      return
    }
    setMicFailure(false)
    setElapsed(0)
    chunksRef.current = []
    requesting.current = true
    try {
      const health = await api.health().catch(() => undefined)
      if (!mounted.current) return
      if (health?.extraction_mode === 'local_rule_engine' && SpeechRecognition) {
        startSpeechFallback()
        return
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mounted.current) { stream.getTracks().forEach(track => track.stop()); return }
      streamRef.current = stream
      if (typeof AudioContext !== 'undefined') {
        try {
          const context = new AudioContext()
          audioContext.current = context
          const analyzer = context.createAnalyser()
          analyzer.fftSize = 256
          context.createMediaStreamSource(stream).connect(analyzer)
          const samples = new Uint8Array(analyzer.fftSize)
          waveformTimer.current = window.setInterval(() => {
            analyzer.getByteTimeDomainData(samples)
            setLevel(Math.max(...samples.map(sample => Math.abs(sample - 128))) / 128)
          }, 48)
        } catch { /* Recording still works without a visual meter. */ }
      }
      const mediaRecorder = new MediaRecorder(stream)
      recorder.current = mediaRecorder
      mediaRecorder.ondataavailable = event => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }
      mediaRecorder.onstop = async () => {
        stopWaveform()
        stream.getTracks().forEach(track => track.stop())
        streamRef.current = null
        recorder.current = null
        setListening(false)
        const mimeType = mediaRecorder.mimeType || 'audio/webm'
        const blob = new Blob(chunksRef.current, { type: mimeType })
        if (!blob.size) return
        setTranscribing(true)
        try {
          const audio_base64 = await blobToBase64(blob)
          const res = await api.transcribe({ audio_base64, mime_type: mimeType.split(';')[0], language: noteLanguage })
          const prior = transcript.trim()
          setTranscript([prior, res.transcript.trim()].filter(Boolean).join(' ').slice(0, 6000))
        } catch {
          setMicFailure(true)
        } finally {
          setTranscribing(false)
        }
      }
      mediaRecorder.start()
      setListening(true)
    } catch {
      streamRef.current?.getTracks().forEach(track => track.stop())
      streamRef.current = null
      stopWaveform()
      if (mounted.current) startSpeechFallback()
    } finally { requesting.current = false }
  }

  const stop = () => {
    if (recorder.current && recorder.current.state !== 'inactive') {
      recorder.current.stop()
      return
    }
    recognition.current?.stop()
  }

  const choose = (demo: Demo) => {
    setTranscript(demo.text)
    setNoteLanguage(demo.language)
    onAnalyze({ ...input, transcript: demo.text, language: demo.language }, demo)
  }
  const bars = [0.4, 0.7, 1, 0.75, 0.45]
  const time = String(Math.floor(elapsed / 60)).padStart(2, '0') + ':' + String(elapsed % 60).padStart(2, '0')

  return (
    <Modal title={billing ? 'Dictate or type a sale' : t.captureTitle} language={language} busy={busy} onClose={onClose}>
      <form onSubmit={event => {
        event.preventDefault()
        if (!listening && transcript.trim() && !busy) onAnalyze({ ...input, transcript: transcript.trim(), language: noteLanguage })
      }}>
        <div className={'recording-panel' + (listening ? ' is-listening' : '')}>
          <div className="waveform" aria-hidden="true">
            {[12, 19, 26, 16, 33, 24, 37, 26, 18, 23, 12].map((height, index) =>
              <span key={index} style={{ height, animationDelay: index * -0.075 + 's' }} />)}
          </div>
          <div className="recording-time" aria-label={listening ? t.listening : undefined}>{time}</div>
          {listening ? (
            <button type="button" className="button primary" onClick={stop}>
              <Square size={16} fill="currentColor" />{t.stop}
              <span className="voice-wave" aria-hidden="true">{bars.map((bar, index) =>
                <i key={index} style={{ height: `${4 + bar * level * 19}px` }} />)}</span>
            </button>
          ) : (
            <button type="button" className="button primary" disabled={!canUseMic || busy || transcribing} onClick={() => void start()}>
              <Mic size={19} />{transcribing ? 'Transcribing...' : t.useMic}
            </button>
          )}
          {(!canUseMic || micFailure) && <p className="muted" role="status">{micFailure ? t.micFailed : t.micUnavailable}</p>}
        </div>
        <div className="form-stack">
          {billing && <p>{billing.prompt}</p>}
          <label>{t.speechLanguage}
            <select value={noteLanguage} disabled={listening || transcribing || busy} onChange={event => setNoteLanguage(event.target.value as Language)}>
              {languages.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label>{t.transcript}
            <textarea data-dialog-autofocus={autoFocus ? '' : undefined} value={transcript} maxLength={6000} rows={4} required
              placeholder={billing?.sample ?? t.transcriptPlaceholder} readOnly={listening || transcribing || busy}
              onChange={event => setTranscript(event.target.value)} />
          </label>
        </div>
        {error && <p className="alert" role="alert">{t.failed}</p>}
        <div className="modal-actions">
          <button className="button secondary" type="button" disabled={busy || transcribing} onClick={onClose}>
            {billing ? 'Enter items manually' : t.cancel}
          </button>
          <button className="button primary" type="submit" disabled={busy || listening || transcribing || !transcript.trim()}>
            {busy ? t.analyzing : billing ? 'Review bill' : t.analyze}
          </button>
        </div>
      </form>
      {billing ? <button type="button" className="button secondary" disabled={listening || busy}
        onClick={() => {
          setTranscript(billing.sample)
          setNoteLanguage('en')
          onAnalyze({ ...input, transcript: billing.sample, language: 'en' })
        }}>Try sample sale</button> : <>
        <h3 className="demo-section-heading">{t.demoSimulation}</h3>
        <DemoButtons language={language} onChoose={choose} disabled={listening || busy} />
      </>}
    </Modal>
  )
}
