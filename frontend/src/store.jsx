import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { getMode, isNative } from './youtubeNative.js'

const Ctx = createContext(null)
export const useStore = () => useContext(Ctx)

function useLocal(key, initial) {
  const [v, setV] = useState(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? JSON.parse(raw) : initial
    } catch {
      return initial
    }
  })
  useEffect(() => localStorage.setItem(key, JSON.stringify(v)), [key, v])
  return [v, setV]
}

const slim = (t) => ({ id: t.id, title: t.title, channel: t.channel, duration: t.duration, thumbnail: t.thumbnail, query: t.query, seconds: t.seconds })

export function StoreProvider({ children }) {
  const [backend, setBackend] = useLocal('mu_backend', '')
  const [favs, setFavs] = useLocal('mu_favs', [])
  const [playlists, setPlaylists] = useLocal('mu_playlists', [])
  const [dmPlayer, setDmPlayer] = useLocal('mu_dm_player', '')
  const [lastPlayed, setLastPlayed] = useLocal('mu_last', null)

  const [current, setCurrent] = useState(null)
  const [queue, setQueue] = useState([])
  const [playing, setPlaying] = useState(false)
  // 'native' | 'backend' | 'embed' (null mientras se comprueba el backend)
  const [mode, setMode] = useState(isNative ? 'native' : null)
  useEffect(() => {
    let cancelled = false
    getMode().then((m) => !cancelled && setMode(m))
    return () => { cancelled = true }
  }, [backend])
  const queueRef = useRef([])
  queueRef.current = queue

  const isFav = (id) => favs.some((t) => t.id === id)
  const toggleFav = (t) =>
    setFavs((f) => (f.some((x) => x.id === t.id) ? f.filter((x) => x.id !== t.id) : [slim(t), ...f]))

  const createPlaylist = (name) => {
    const id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now())
    setPlaylists((p) => [...p, { id, name: name.trim() || 'Nueva lista', tracks: [] }])
    return id
  }
  const deletePlaylist = (id) => setPlaylists((p) => p.filter((x) => x.id !== id))
  const addToPlaylist = (pid, t) =>
    setPlaylists((p) =>
      p.map((pl) => (pl.id === pid && !pl.tracks.some((x) => x.id === t.id) ? { ...pl, tracks: [...pl.tracks, slim(t)] } : pl))
    )
  const removeFromPlaylist = (pid, tid) =>
    setPlaylists((p) => p.map((pl) => (pl.id === pid ? { ...pl, tracks: pl.tracks.filter((x) => x.id !== tid) } : pl)))

  const play = useCallback((track, list) => {
    setQueue(list && list.length ? list : [track])
    setCurrent(track)
  }, [])

  const step = useCallback(
    (dir) => {
      const q = queueRef.current
      setCurrent((cur) => {
        if (!cur || !q.length) return cur
        const i = q.findIndex((t) => t.id === cur.id)
        return q[(i + dir + q.length) % q.length]
      })
    },
    []
  )
  const next = useCallback(() => step(1), [step])
  const prev = useCallback(() => step(-1), [step])

  return (
    <Ctx.Provider
      value={{
        backend, setBackend, mode, dmPlayer, setDmPlayer, lastPlayed, setLastPlayed, favs, isFav, toggleFav,
        playlists, createPlaylist, deletePlaylist, addToPlaylist, removeFromPlaylist,
        current, queue, play, next, prev, playing, setPlaying,
      }}
    >
      {children}
    </Ctx.Provider>
  )
}
