import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '../store.jsx'
import Equalizer3D from './Equalizer3D.jsx'
import DailymotionSync from './DailymotionSync.jsx'
import Mixer, { BANDS } from './Mixer.jsx'
import YouTubeEmbed from './YouTubeEmbed.jsx'
import { useCoverColor } from '../useCoverColor.js'
import { MediaSession } from '@jofr/capacitor-media-session'
import { api, getMode, isYtId } from '../youtubeNative.js'

const fmt = (s) => {
  if (!isFinite(s)) return '0:00'
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}

const stored = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback }
}

/*
 * <audio> = reproductor maestro: sonido, ecualizador, barra de progreso y notificación.
 * En la web sin backend lo sustituye el reproductor embebido de YouTube. El videoclip de Dailymotion es opcional,
 * va en silencio y sigue al audio.
 */
export default function PlayerBar() {
  const { current, queue, play, backend, mode, next, prev, isFav, toggleFav, playing, setPlaying, dmPlayer, setLastPlayed } = useStore()
  const halo = useCoverColor(backend, current?.thumbnail)
  const [embedId, setEmbedId] = useState(null) // solo en modo sin backend
  const embedRef = useRef(null)
  const upcomingRef = useRef(null)
  const media = () => (embedId ? embedRef.current : audioRef.current)
  const audioRef = useRef(null)
  const audioCtxRef = useRef(null)
  const analyserRef = useRef(null)
  const panelRef = useRef(null)
  const filtersRef = useRef([])
  const gainRef = useRef(null)
  const ytIdRef = useRef(null)
  const [showMixer, setShowMixer] = useState(false)
  const [gains, setGains] = useState(() => stored('mu_eq', [0, 0, 0, 0, 0]))
  const [volume, setVolume] = useState(() => stored('mu_vol', 1))
  const mix = useRef({ gains, volume })
  mix.current = { gains, volume }

  // volumen con GainNode (en iPhone audio.volume no hace nada)
  useEffect(() => {
    filtersRef.current.forEach((f, i) => { f.gain.value = gains[i] })
    if (gainRef.current) gainRef.current.gain.value = volume
    else if (audioRef.current) audioRef.current.volume = volume
    localStorage.setItem('mu_eq', JSON.stringify(gains))
    localStorage.setItem('mu_vol', JSON.stringify(volume))
  }, [gains, volume])

  const [showVideo, setShowVideo] = useState(false)
  const [video, setVideo] = useState(null)
  const [videoMsg, setVideoMsg] = useState('')
  const [mini, setMini] = useState(() => localStorage.getItem('mu_mini') === '1')
  const [isFs, setIsFs] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [time, setTime] = useState(0)
  const [dur, setDur] = useState(0)

  // algunos audios unidos desde HLS no declaran su duración: usar la de la búsqueda
  const total = isFinite(dur) && dur > 0 ? dur : current?.seconds || 0

  useEffect(() => localStorage.setItem('mu_mini', mini ? '1' : '0'), [mini])

  useEffect(() => {
    const onFs = () => setIsFs(!!document.fullscreenElement && document.fullscreenElement === panelRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const toggleFullscreen = () => {
    if (document.fullscreenElement) return document.exitFullscreen()
    panelRef.current?.requestFullscreen?.().catch(() => {})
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
        // audio -> mesa de mezclas -> analizador (ecualizador 3D) -> volumen -> altavoces
        filtersRef.current = BANDS.map((band, i) => {
          const f = ctx.createBiquadFilter()
          f.type = band.type
          f.frequency.value = band.freq
          f.gain.value = mix.current.gains[i]
          return f
        })
        const out = ctx.createGain()
        out.gain.value = mix.current.volume
        a.volume = 1
        const chain = [src, ...filtersRef.current, an, out, ctx.destination]
        chain.slice(0, -1).forEach((node, i) => node.connect(chain[i + 1]))
        gainRef.current = out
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
    a.pause()
    setError('')
    setLoading(true)
    setTime(0)
    setDur(0)
    ytIdRef.current = null
    upcomingRef.current = null
    embedRef.current?.pause()
    ;(async () => {
      try {
        // canciones de discos (iTunes) o favoritos de fuentes antiguas: se buscan en YouTube Music
        const id = await api.resolve(current)
        if (cancelled) return
        if ((await getMode()) === 'embed') {
          a.removeAttribute('src')
          ytIdRef.current = id
          setEmbedId(id)
          setLastPlayed({ id, title: current.title, channel: current.channel })
          return
        }
        setEmbedId(null)
        const source = await api.audio(id)
        if (cancelled) return
        ytIdRef.current = id
        setLastPlayed({ id, title: current.title, channel: current.channel })
        if (source.crossOrigin) a.crossOrigin = source.crossOrigin
        else a.removeAttribute('crossorigin')
        a.src = source.src
        ensureAudio()
        await a.play()
        // dejar lista la siguiente, para enlazar sin esperas con la pantalla apagada
        const i = queue.findIndex((t) => t.id === current.id)
        let upcoming = queue[i + 1]
        if (!upcoming) {
          const list = await api.recommend(id).catch(() => [])
          if (cancelled) return
          upcomingRef.current = list.length ? list : null
          upcoming = list[0]
        }
        if (upcoming && isYtId(upcoming.id)) api.prefetch(upcoming.id).catch(() => {})
      } catch (e) {
        if (!cancelled && e.name !== 'AbortError') setError(`No se pudo reproducir: ${e.message}`)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [current?.id, backend, mode, ensureAudio])

  // videoclip: solo se busca con el botón "Ver Vídeo" activado
  useEffect(() => {
    setVideo(null)
    setVideoMsg('')
    if (!showVideo || !current) return
    let cancelled = false
    setVideoMsg('Buscando videoclip…')
    const q = current.query || current.title
    api.video(q, current.seconds)
      .then((list) => {
        if (cancelled) return
        setVideo(list[0] || null)
        setVideoMsg(list[0] ? '' : 'No hay videoclip de esta canción en Dailymotion')
      })
      .catch(() => !cancelled && setVideoMsg('No se pudo buscar el videoclip'))
    return () => { cancelled = true }
  }, [showVideo, current?.id, backend])

  // Notificación del reproductor y pantalla de bloqueo. En Android este plugin levanta
  // un servicio en primer plano (mediaPlayback) que mantiene la música al salir de la app.
  useEffect(() => {
    if (!current) return
    MediaSession.setMetadata({
      title: current.title,
      artist: current.channel || '',
      album: 'IGP Sound',
      artwork: current.thumbnail ? [{ src: current.thumbnail, sizes: '480x480' }] : [],
    }).catch(() => {})
  }, [current])

  // los botones de la notificación llaman siempre a la versión actual de cada acción
  const actions = useRef({})
  actions.current = {
    play: () => media()?.play(),
    pause: () => media()?.pause(),
    previoustrack: prev,
    nexttrack: next,
    seekto: (d) => { const m = media(); if (m) m.currentTime = d.seekTime },
  }

  useEffect(() => {
    Object.keys(actions.current).forEach((action) => {
      MediaSession.setActionHandler({ action }, (d) => actions.current[action](d)).catch(() => {})
    })
  }, [])

  const announce = (state) => {
    setPlaying(state === 'playing')
    MediaSession.setPlaybackState({ playbackState: state }).catch(() => {})
  }

  const lastPosition = useRef(0)
  const onTime = () => {
    const m = media()
    if (!m) return
    setTime(m.currentTime)
    if (embedId) setDur(m.duration)
    const length = total || m.duration
    if (length > 0 && isFinite(length) && Date.now() - lastPosition.current > 1000) {
      lastPosition.current = Date.now()
      MediaSession.setPositionState({ duration: length, position: Math.min(m.currentTime, length), playbackRate: m.playbackRate }).catch(() => {})
    }
  }

  // al terminar la cola, seguir con recomendaciones basadas en lo último escuchado
  const onEnded = async () => {
    const last = queue.findIndex((t) => t.id === current.id) === queue.length - 1
    if (last && ytIdRef.current) {
      try {
        const list = upcomingRef.current || (await api.recommend(ytIdRef.current))
        if (list.length) return play(list[0], list)
      } catch {}
    }
    next()
  }

  const toggle = () => {
    const m = media()
    if (!m) return
    if (!embedId) ensureAudio()
    m.paused ? m.play() : m.pause()
  }

  const floating = showVideo && mini && !isFs

  return (
    <div className={`fixed inset-x-0 z-50 bottom-[3.9rem] md:bottom-0 md:left-60 ${current ? '' : 'hidden'}`}>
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
          onPlay={() => { announce('playing'); ensureAudio() }}
          onPause={() => announce('paused')}
          onEnded={onEnded}
          onTimeUpdate={onTime}
          onDurationChange={(e) => setDur(e.currentTarget.duration)}
          onError={(e) => e.currentTarget.getAttribute('src') && setError('Error al cargar el audio.')}
        />
      </div>

      {/* mesa de mezclas extensible */}
      {showMixer && !embedId && (
        <div className="relative glass">
          <Mixer gains={gains} setGains={setGains} volume={volume} setVolume={setVolume} />
        </div>
      )}

      {/* videoclip (opcional) + ecualizador 3D */}
      <div className={`relative flex flex-col md:flex-row gap-3 px-3 pt-3 glass`}>
        {embedId && (
          <div className="relative w-full md:w-[356px] h-[200px] shrink-0 rounded-lg overflow-hidden bg-black">
            <YouTubeEmbed
              videoId={embedId}
              controlRef={embedRef}
              volume={volume}
              onPlay={() => announce('playing')}
              onPause={() => announce('paused')}
              onEnded={onEnded}
              onTime={onTime}
              onError={setError}
            />
          </div>
        )}
        {showVideo && !embedId && current && (
          <div
            ref={panelRef}
            className={
              isFs
                ? 'relative w-full h-full bg-black'
                : floating
                ? 'absolute right-3 bottom-full mb-2 w-48 aspect-video z-10 shadow-2xl rounded-lg overflow-hidden bg-black'
                : 'relative w-full md:w-80 aspect-video max-h-44 md:max-h-none rounded-lg overflow-hidden bg-black'
            }
          >
            {video ? (
              <DailymotionSync audioRef={audioRef} video={video} playerId={dmPlayer} />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-center text-xs text-white/60 p-3">{videoMsg}</div>
            )}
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
        )}
        <div className={`flex-1 rounded-lg bg-black/30 overflow-hidden ${showVideo && !floating ? 'h-20 md:h-auto' : 'h-24'}`}>
          {current && <Equalizer3D analyserRef={analyserRef} playing={playing} />}
        </div>
      </div>

      {/* Controles */}
      <div className="relative flex items-center gap-3 p-3 glass">
        {current?.thumbnail && <img src={current.thumbnail} alt="" className="hidden sm:block w-14 h-14 rounded-lg object-cover" />}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold truncate">{current?.title}</div>
          <div className="text-xs text-white/50 truncate" title={error}>
            {error ? <span className="text-pink">{error}</span> : loading ? 'Cargando…' : current?.channel}
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[11px] text-white/50 w-9 text-right">{fmt(time)}</span>
            <input
              type="range"
              min={0}
              max={total}
              step={0.5}
              value={Math.min(time, total)}
              onChange={(e) => { const m = media(); if (m) m.currentTime = +e.target.value }}
              className="flex-1 min-w-0 h-1"
            />
            <span className="text-[11px] text-white/50 w-9">{fmt(total)}</span>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button onClick={() => current && toggleFav(current)} className={`hidden sm:block w-9 h-9 text-lg ${current && isFav(current.id) ? 'text-pink' : 'text-white/60'}`}>
            {current && isFav(current.id) ? '♥' : '♡'}
          </button>
          <label className="hidden lg:flex items-center gap-1 text-xs mr-1" title="Volumen">
            🔊
            <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => setVolume(+e.target.value)} className="w-20 h-1" />
          </label>
          <button
            onClick={() => setShowMixer((m) => !m)}
            disabled={!!embedId}
            className={`disabled:opacity-30 w-9 h-9 rounded-full text-lg ${showMixer ? 'bg-neon text-black' : 'hover:text-neon'}`}
            title="Mesa de mezclas"
          >
            🎚
          </button>
          <button onClick={prev} className="w-8 h-9 text-lg hover:text-neon" title="Anterior">⏮</button>
          <button onClick={toggle} className="w-11 h-11 rounded-full bg-neon text-black text-lg font-bold" title="Play / Pausa">
            {playing ? '❚❚' : '▶'}
          </button>
          <button onClick={next} className="w-8 h-9 text-lg hover:text-neon" title="Siguiente">⏭</button>
          <button
            onClick={() => setShowVideo((v) => !v)}
            hidden={!!embedId}
            className={`ml-1 px-3 h-9 rounded-full text-xs font-semibold border whitespace-nowrap ${showVideo ? 'bg-neon text-black border-neon' : 'border-white/20 hover:border-neon'}`}
          >
            {showVideo ? 'Ocultar' : 'Ver Vídeo'}
          </button>
        </div>
      </div>
    </div>
  )
}
