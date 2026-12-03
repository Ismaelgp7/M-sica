import { useEffect, useRef, useState } from 'react'

// Videoclip de Dailymotion en silencio, siguiendo al <audio> (que manda siempre).
//  - Con Player ID (Ajustes): SDK oficial -> play, pausa, saltos y corrección de desfase.
//  - Sin Player ID: el embed no admite órdenes, así que se recarga en el segundo exacto
//    al reanudar o saltar, y se retira en pausa.
const LEAD = 1.2 // segundos de adelanto para compensar lo que tarda en cargar el embed

function loadSdk(playerId) {
  const id = `dm-sdk-${playerId}`
  return new Promise((resolve, reject) => {
    if (window.dailymotion?.createPlayer && document.getElementById(id)) return resolve()
    const s = document.createElement('script')
    s.id = id
    s.src = `https://geo.dailymotion.com/libs/player/${playerId}.js`
    s.onload = () => {
      if (window.dailymotion?.createPlayer) resolve()
      else window.dailymotion = { onScriptLoaded: resolve }
    }
    s.onerror = () => { s.remove(); reject(new Error('Player ID no válido')) }
    document.head.appendChild(s)
  })
}

function SdkPlayer({ audioRef, video, playerId, onFail }) {
  const host = useRef(null)

  useEffect(() => {
    const a = audioRef.current
    let player = null
    let timer = null
    let dead = false
    const target = document.createElement('div')
    target.id = `dm-player-${Date.now()}`
    host.current.appendChild(target)

    const play = () => { player?.seek(a.currentTime); player?.play() }
    const pause = () => player?.pause()
    const seek = () => player?.seek(a.currentTime)
    const drift = async () => {
      if (!player || a.paused || document.hidden) return
      const s = await player.getState()
      if (s.playerIsPlayingAd) return // durante un anuncio no se puede mover
      if (!s.playerIsPlaying) player.play()
      if (Math.abs(s.videoTime - a.currentTime) > 1) player.seek(a.currentTime)
    }

    ;(async () => {
      try {
        await loadSdk(playerId)
        const p = await window.dailymotion.createPlayer(target.id, {
          video: video.id,
          params: { mute: true, startTime: Math.floor(a.currentTime) },
        })
        if (dead) return p.destroy?.()
        player = p
        player.setMute(true)
        a.paused ? pause() : play()
        a.addEventListener('play', play)
        a.addEventListener('pause', pause)
        a.addEventListener('seeked', seek)
        document.addEventListener('visibilitychange', drift)
        timer = setInterval(drift, 2000)
      } catch (e) {
        console.warn('SDK de Dailymotion', e)
        if (!dead) onFail()
      }
    })()

    return () => {
      dead = true
      clearInterval(timer)
      a.removeEventListener('play', play)
      a.removeEventListener('pause', pause)
      a.removeEventListener('seeked', seek)
      document.removeEventListener('visibilitychange', drift)
      player?.destroy?.()
      if (host.current) host.current.innerHTML = ''
    }
  }, [video.id, playerId])

  return <div ref={host} className="w-full h-full [&>*]:!w-full [&>*]:!h-full" />
}

function BasicEmbed({ audioRef, video }) {
  const [start, setStart] = useState(null) // null = en pausa

  useEffect(() => {
    const a = audioRef.current
    let t = null
    // se agrupan las órdenes seguidas (arrastrar la barra) en una sola recarga
    const sync = () => {
      clearTimeout(t)
      t = setTimeout(() => {
        setStart(a.paused ? null : { at: Math.floor(a.currentTime + LEAD), key: Date.now() })
      }, 350)
    }
    const visible = () => !document.hidden && sync()
    sync()
    const events = ['playing', 'pause', 'seeked']
    events.forEach((e) => a.addEventListener(e, sync))
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearTimeout(t)
      events.forEach((e) => a.removeEventListener(e, sync))
      document.removeEventListener('visibilitychange', visible)
    }
  }, [video.id])

  if (!start) {
    return (
      <div className="relative w-full h-full">
        <img src={video.thumbnail} alt="" className="w-full h-full object-cover opacity-60" />
        <span className="absolute inset-0 flex items-center justify-center text-3xl">❚❚</span>
      </div>
    )
  }
  return (
    <iframe
      key={start.key}
      title={video.title}
      src={`https://geo.dailymotion.com/player.html?video=${encodeURIComponent(video.id)}&autoplay=1&mute=true&startTime=${start.at}`}
      allow="autoplay; fullscreen; picture-in-picture"
      className="w-full h-full border-0 pointer-events-none"
    />
  )
}

export default function DailymotionSync({ audioRef, video, playerId }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [playerId, video.id])

  return playerId && !failed ? (
    <SdkPlayer audioRef={audioRef} video={video} playerId={playerId} onFail={() => setFailed(true)} />
  ) : (
    <BasicEmbed audioRef={audioRef} video={video} />
  )
}
