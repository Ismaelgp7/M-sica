import { useEffect, useRef } from 'react'

let apiPromise
const loadApi = () =>
  (apiPromise ||= new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT)
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    s.onerror = () => { apiPromise = null; reject(new Error('no se pudo cargar YouTube')) }
    document.head.appendChild(s)
  }))

/*
 * Reproductor de respaldo para la web sin backend. Deja en controlRef un objeto con la
 * misma forma básica que un <audio> (play, pause, paused, currentTime, duration).
 * El reproductor tiene que verse: lo exigen las normas de YouTube.
 */
export default function YouTubeEmbed({ videoId, controlRef, volume, onPlay, onPause, onEnded, onTime, onError }) {
  const host = useRef(null)
  const player = useRef(null)
  const cb = useRef({})
  cb.current = { videoId, volume, onPlay, onPause, onEnded, onTime, onError }

  useEffect(() => {
    let dead = false
    let timer
    const el = document.createElement('div')
    host.current.appendChild(el)
    loadApi().then((YT) => {
      if (dead) return
      const p = new YT.Player(el, {
        width: '100%',
        height: '100%',
        videoId: cb.current.videoId,
        playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
        events: {
          onReady: () => {
            player.current = p
            p.setVolume(cb.current.volume * 100)
            if (p.getVideoData().video_id !== cb.current.videoId) p.loadVideoById(cb.current.videoId)
            controlRef.current = {
              play: async () => p.playVideo(),
              pause: () => p.pauseVideo(),
              get paused() { return p.getPlayerState() !== 1 },
              get currentTime() { return p.getCurrentTime() || 0 },
              set currentTime(t) { p.seekTo(t, true) },
              get duration() { return p.getDuration() || 0 },
              playbackRate: 1,
            }
            timer = setInterval(() => cb.current.onTime(), 500)
          },
          onStateChange: (e) => {
            if (e.data === 1) cb.current.onPlay()
            if (e.data === 2) cb.current.onPause()
            if (e.data === 0) cb.current.onEnded()
          },
          onError: () => cb.current.onError('YouTube no permite reproducir este vídeo fuera de su web'),
        },
      })
    }).catch((e) => cb.current.onError(e.message))
    return () => {
      dead = true
      clearInterval(timer)
      controlRef.current = null
      player.current?.destroy()
      player.current = null
      el.remove()
    }
  }, [controlRef])

  useEffect(() => { player.current?.loadVideoById(videoId) }, [videoId])
  useEffect(() => { player.current?.setVolume(volume * 100) }, [volume])

  return <div ref={host} className="w-full h-full [&>iframe]:w-full [&>iframe]:h-full" />
}
