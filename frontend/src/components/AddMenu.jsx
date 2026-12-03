import { useState } from 'react'
import { useStore } from '../store.jsx'

export default function AddMenu({ track }) {
  const { playlists, addToPlaylist, createPlaylist } = useStore()
  const [open, setOpen] = useState(false)

  const newList = () => {
    const name = prompt('Nombre de la nueva playlist')
    if (name === null) return
    addToPlaylist(createPlaylist(name), track)
    setOpen(false)
  }

  return (
    <span className="relative inline-block">
      <button onClick={() => setOpen((o) => !o)} className="w-9 h-9 rounded-full text-lg text-white/60 hover:bg-white/10" title="Añadir a playlist">
        +
      </button>
      {open && (
        <div className="absolute z-30 left-0 bottom-full mb-1 w-52 bg-zinc-900/90 backdrop-blur-xl border border-white/10 rounded-xl p-1 shadow-xl">
          {playlists.map((p) => (
            <button
              key={p.id}
              onClick={() => { addToPlaylist(p.id, track); setOpen(false) }}
              className="w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-white/10 truncate"
            >
              {p.name} {p.tracks.some((t) => t.id === track.id) && '✔'}
            </button>
          ))}
          <button onClick={newList} className="w-full text-left px-3 py-2 rounded-lg text-sm text-neon hover:bg-white/10">
            + Nueva playlist
          </button>
        </div>
      )}
    </span>
  )
}
