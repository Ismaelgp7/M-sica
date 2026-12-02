import { useState } from 'react'
import { useStore } from '../store.jsx'
import TrackCard from './TrackCard.jsx'

function Grid({ tracks, onRemove }) {
  if (!tracks.length) return <p className="text-white/50 mt-4">Aquí no hay nada todavía.</p>
  return (
    <div className="grid gap-4 mt-4 grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
      {tracks.map((t) => (
        <TrackCard key={t.id} track={t} list={tracks} onRemove={onRemove ? () => onRemove(t.id) : undefined} />
      ))}
    </div>
  )
}

export default function LibraryView({ mode }) {
  const { favs, playlists, createPlaylist, deletePlaylist, removeFromPlaylist, play } = useStore()
  const [name, setName] = useState('')
  const [open, setOpen] = useState(null)

  if (mode === 'favs') {
    return (
      <div>
        <h1 className="text-3xl font-bold">Tus Me gusta</h1>
        <Grid tracks={favs} />
      </div>
    )
  }

  const selected = playlists.find((p) => p.id === open)

  return (
    <div>
      <h1 className="text-3xl font-bold">Mis Playlists</h1>
      <form
        className="flex gap-2 mt-4 max-w-md"
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          createPlaylist(name)
          setName('')
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nueva playlist…"
          className="flex-1 rounded-lg bg-white/10 px-3 py-2 outline-none focus:ring-2 ring-neon"
        />
        <button className="px-4 rounded-lg bg-neon text-black font-semibold">Crear</button>
      </form>

      {!selected ? (
        <div className="grid gap-3 mt-6 grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
          {playlists.map((p) => (
            <div key={p.id} className="rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 p-4 relative">
              <button onClick={() => setOpen(p.id)} className="block w-full text-left">
                <div className="aspect-square rounded-lg bg-gradient-to-br from-violet via-pink to-neon/70 flex items-center justify-center text-4xl overflow-hidden">
                  {p.tracks[0] ? <img src={p.tracks[0].thumbnail} alt="" className="w-full h-full object-cover" /> : '♪'}
                </div>
                <div className="mt-2 font-semibold truncate">{p.name}</div>
                <div className="text-xs text-white/50">{p.tracks.length} canciones</div>
              </button>
              <button
                onClick={() => confirm(`¿Borrar "${p.name}"?`) && deletePlaylist(p.id)}
                className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/60 hover:bg-pink"
                title="Borrar playlist"
              >
                🗑
              </button>
            </div>
          ))}
          {!playlists.length && <p className="text-white/50">Crea tu primera playlist arriba.</p>}
        </div>
      ) : (
        <div className="mt-6">
          <div className="flex items-center gap-3">
            <button onClick={() => setOpen(null)} className="text-white/60 hover:text-white">← Volver</button>
            <h2 className="text-2xl font-bold">{selected.name}</h2>
            {selected.tracks.length > 0 && (
              <button onClick={() => play(selected.tracks[0], selected.tracks)} className="ml-auto px-4 py-2 rounded-full bg-neon text-black font-semibold">
                ▶ Reproducir
              </button>
            )}
          </div>
          <Grid tracks={selected.tracks} onRemove={(tid) => removeFromPlaylist(selected.id, tid)} />
        </div>
      )}
    </div>
  )
}
