import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '../store.jsx'
import Equalizer3D from './Equalizer3D.jsx'
import { useCoverColor } from '../useCoverColor.js'

const fmt = (s) => {
  if (!isFinite(s)) return '0:00'
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}

/*
 * YouTube ya no entrega vídeo+audio en un solo archivo, así que el backend da dos pistas:
 *  - <audio>  = reproductor maestro (sonido, ecualizador, barra de progreso, pantalla de bloqueo)
 *  - <video>  = pista de vídeo muda, sincronizada con el audio (solo se descarga en Modo Vídeo)
 */
export default function PlayerBar() {
  const { current, backend, next, prev, isFav, toggleFav, playing, setPlaying } = useStore()
  const halo = useCoverColor(backend, current?.thumbnail)
  const audioRef = useRef(null)
  const videoRef = useRef(null)
  const audioCtxRef = useRef(null)
  const analyserRef = useRef(null)
  const streamRef = useRef(null)

  const [mode, setMode] = useState(() => localStorage.getItem('mu_mode') || 'video')
  const [streamTick, setStreamTick] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [time, setTime] = useState(0)
  const [dur, setDur] = useState(0)
  const videoMode = mode === 'video'
  const panelRef = useRef(null)
  const [mini, setMini] = useState(() => localStorage.getItem('mu_mini') === '1')
  const [isFs, setIsFs] = useState(false)

  useEffect(() => localStorage.setItem('mu_mode', mode), [mode])
  useEffect(() => localStorage.setItem('mu_mini', mini ? '1' : '0'), [mini])

  useEffect(() => {
    const onFs = () => setIsFs(!!document.fullscreenElement && document.fullscreenElement === panelRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const toggleFullscreen = () => {
    if (document.fullscreenElement) return document.exitFullscreen()
    const p = panelRef.current
    if (p?.requestFullscreen) p.requestFullscreen().catch(() => {})
    else videoRef.current?.webkitEnterFullscreen?.() // iPhone: pantalla completa nativa del vídeo
  }

  // Web Audio: <audio> -> Analyser -> salida (una sola vez por elemento)
  const ensureAudio = useCallback(() => {
    const a = audioRef.current
    if (!a) return
    if (!audioCtxRef.current) {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext
        const ctx = new Ctx()
        const src = ctx.createMediaElementSource(a)
        const an = ctx.createAnalyser()
        an.fftSize = 256
        an.smoothingTimeConstant = 0.75
        src.connect(an)
        an.connect(ctx.destination)
        audioCtxRef.current = ctx
        analyserRef.current = an
        // con la pantalla apagada algunos navegadores suspenden el contexto: lo reanudamos
        ctx.onstatechange = () => {
          if (ctx.state !== 'running' && !a.paused) ctx.resume().catch(() => {})
        }
      } catch (e) {
        console.warn('Web Audio no disponible, ecualizador en modo respaldo', e)
      }
    }
    audioCtxRef.current?.resume?.().catch(() => {})
  }, [])

  // cargar pista
  useEffect(() => {
    const a = audioRef.current
    if (!current || !a) return
    let cancelled = false
    streamRef.current = null
    setError('')
    setLoading(true)
    setTime(0)
    setDur(0)
    ;(async () => {
      try {
        // canciones de un disco: buscar en YouTube la versión que más se parece (por título y duración)
        let ytId = current.id
        if (current.query) {
          const rr = await fetch(`${backend}/resolve?q=${encodeURIComponent(current.query)}&secs=${current.seconds || 0}`)
          if (!rr.ok) throw new Error('resolve ' + rr.status)
          ytId = (await rr.json()).id
          if (cancelled) return
        }
        const r = await fetch(`${backend}/stream?id=${ytId}`)
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status)
        if (cancelled) return
        streamRef.current = j
        a.crossOrigin = 'anonymous'
        a.src = backend + j.proxy_audio
        setStreamTick((t) => t + 1)
        ensureAudio()
        await a.play()
      } catch (e) {
        // muestra el mensaje real del servidor (p. ej. lo que diga YouTube)
        if (!cancelled && e.name !== 'AbortError') setError(`No se pudo reproducir: ${e.message}`)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [current?.id, backend, ensureAudio])

  // pista de vídeo: solo en Modo Vídeo
  useEffect(() => {
    const v = videoRef.current
    const a = audioRef.current
    if (!v) return
    const s = streamRef.current
    if (!videoMode || !s?.proxy_video) return
    const url = backend + s.proxy_video
    if (v.getAttribute('data-src') !== url) {
      v.setAttribute('data-src', url)
      v.src = url
      v.onloadedmetadata = () => {
        v.currentTime = a.currentTime
        if (!a.paused) v.play().catch(() => {})
      }
    } else {
      v.currentTime = a.currentTime
      if (!a.paused) v.play().catch(() => {})
    }
  }, [videoMode, streamTick, backend])

  // sincronización audio -> vídeo
  const syncVideo = (type) => {
    const v = videoRef.current
    const a = audioRef.current
    if (!v || !v.src) return
    if (type === 'play') v.play().catch(() => {})
    else if (type === 'pause') v.pause()
    else if (type === 'seek') v.currentTime = a.currentTime
    else if (type === 'time' && Math.abs(v.currentTime - a.currentTime) > 0.35) v.currentTime = a.currentTime
  }

  // Media Session (pantalla de bloqueo)
  useEffect(() => {
    if (!('mediaSession' in navigator) || !current) return
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.title,
      artist: current.channel || '',
      album: 'IGP Sound',
      artwork: [{ src: current.thumbnail, sizes: '480x360', type: 'image/jpeg' }],
    })
  }, [current])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const a = audioRef.current
    const ms = navigator.mediaSession
    const set = (act, fn) => { try { ms.setActionHandler(act, fn) } catch {} }
    set('play', () => a.play())
    set('pause', () => a.pause())
    set('previoustrack', prev)
    set('nexttrack', next)
    set('seekto', (d) => { a.currentTime = d.seekTime })
    set('seekbackward', (d) => { a.currentTime = Math.max(0, a.currentTime - (d.seekOffset || 10)) })
    set('seekforward', (d) => { a.currentTime = a.currentTime + (d.seekOffset || 10) })
    return () => ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'seekbackward', 'seekforward'].forEach((x) => set(x, null))
  }, [next, prev])

  const onTime = () => {
    const a = audioRef.current
    setTime(a.currentTime)
    syncVideo('time')
    if ('mediaSession' in navigator && isFinite(a.duration) && a.duration > 0) {
      try {
        navigator.mediaSession.setPositionState({ duration: a.duration, position: a.currentTime, playbackRate: a.playbackRate })
      } catch {}
    }
  }

  const toggle = () => {
    const a = audioRef.current
    ensureAudio()
    a.paused ? a.play() : a.pause()
  }

  return (
    <div
      className={`fixed inset-x-0 z-50 bottom-[3.9rem] md:bottom-0 md:left-60 ${current ? '' : 'hidden'}`}
    >
      {/* halo ambiental detrás del reproductor, con el color de la carátula */}
      <div
        aria-hidden
        className={`pointer-events-none absolute -inset-x-4 -top-16 bottom-0 blur-3xl transition-all duration-1000 ${playing ? 'opacity-70' : 'opacity-35'}`}
        style={{ background: `radial-gradient(ellipse at 50% 70%, rgb(${halo}), transparent 70%)` }}
      />
      <div className="relative glass border-t">
      <audio
        ref={audioRef}
        preload="auto"
        onPlay={() => { setPlaying(true); ensureAudio(); syncVideo('play') }}
        onPause={() => { setPlaying(false); syncVideo('pause') }}
        onWaiting={() => syncVideo('pause')}
        onPlaying={() => syncVideo('play')}
        onSeeked={() => syncVideo('seek')}
        onEnded={next}
        onTimeUpdate={onTime}
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
        onError={() => setError('Error al cargar el audio (el servidor puede estar despertando).')}
      />

      {/* Modo Vídeo: vídeo + ecualizador 3D. En modo Audio no se renderiza ni se descarga el vídeo. */}
      {videoMode && (
        <div
          ref={panelRef}
          className={
            isFs
              ? 'relative w-full h-full bg-black'
              : mini
              ? 'absolute right-3 bottom-full mb-2 w-44 z-10 shadow-2xl'
              : 'flex flex-col md:flex-row gap-3 p-3 pb-0'
          }
        >
          <div
            className={
              isFs ? 'absolute inset-0' : mini ? 'relative w-full aspect-video' : 'relative w-full md:w-80 aspect-video max-h-44 md:max-h-none'
            }
          >
            <video ref={videoRef} muted playsInline preload="auto" className="w-full h-full rounded-lg bg-black object-contain" />
            <div className="absolute top-1 right-1 flex gap-1">
              {!isFs && (
                <button onClick={() => setMini((m) => !m)} className="w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 text-sm" title={mini ? 'Restaurar' : 'Minimizar'}>
                  {mini ? '▢' : '▁'}
                </button>
              )}
              <button onClick={toggleFullscreen} className="w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 text-sm" title="Pantalla completa">
                {isFs ? '✕' : '⛶'}
              </button>
            </div>
          </div>
          {(isFs || !mini) && (
            <div
              className={
                isFs
                  ? 'absolute inset-x-0 bottom-0 h-1/3 pointer-events-none'
                  : 'flex-1 h-28 md:h-auto min-h-24 rounded-lg bg-black/40 overflow-hidden'
              }
            >
              <Equalizer3D analyserRef={analyserRef} playing={playing} />
            </div>
          )}
        </div>
      )}

      {/* Controles */}
      <div className="flex items-center gap-3 p-3">
        {!videoMode && current && <img src={current.thumbnail} alt="" className="w-14 h-14 rounded-lg object-cover" />}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold truncate">{current?.title}</div>
          <div className="text-xs text-white/50 truncate">
            {error ? <span className="text-pink">{error}</span> : loading ? 'Cargando…' : current?.channel}
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[11px] text-white/50 w-9 text-right">{fmt(time)}</span>
            <input
              type="range"
              min={0}
              max={dur || 0}
              step={0.5}
              value={Math.min(time, dur || 0)}
              onChange={(e) => { audioRef.current.currentTime = +e.target.value }}
              className="flex-1 h-1"
            />
            <span className="text-[11px] text-white/50 w-9">{fmt(dur)}</span>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button onClick={() => current && toggleFav(current)} className={`hidden sm:block w-9 h-9 text-lg ${current && isFav(current.id) ? 'text-pink' : 'text-white/60'}`}>
            {current && isFav(current.id) ? '♥' : '♡'}
          </button>
          <button onClick={prev} className="w-9 h-9 text-lg hover:text-neon" title="Anterior">⏮</button>
          <button onClick={toggle} className="w-11 h-11 rounded-full bg-neon text-black text-lg font-bold" title="Play / Pausa">
            {playing ? '❚❚' : '▶'}
          </button>
          <button onClick={next} className="w-9 h-9 text-lg hover:text-neon" title="Siguiente">⏭</button>
          <button
            onClick={() => setMode(videoMode ? 'audio' : 'video')}
            className="ml-1 px-3 h-9 rounded-full text-xs font-semibold border border-white/20 hover:border-neon"
            title="Alternar modo"
          >
            {videoMode ? '🎬 Vídeo' : '🎧 Audio'}
          </button>
        </div>
      </div>
      </div>
    </div>
  )
}
