import { useStore } from '../store.jsx'
import AddMenu from './AddMenu.jsx'

export default function TrackCard({ track, list, onRemove }) {
  const { play, current, isFav, toggleFav } = useStore()
  const active = current?.id === track.id

  return (
    <div className={`relative group rounded-xl p-3 bg-white/5 hover:bg-white/10 border border-white/10 transition ${active ? 'ring-1 ring-neon' : ''}`}>
      <button onClick={() => play(track, list)} className="block w-full text-left">
        <div className="relative aspect-video rounded-lg overflow-hidden bg-black">
          <img src={track.thumbnail} alt="" loading="lazy" className="w-full h-full object-cover" />
          {track.duration && (
            <span className="absolute bottom-1 right-1 text-[11px] bg-black/80 px-1.5 rounded">{track.duration}</span>
          )}
          <span className="absolute inset-0 flex items-center justify-center text-3xl bg-black/40 opacity-0 group-hover:opacity-100 transition">▶</span>
        </div>
        <div className="mt-2 text-sm font-semibold line-clamp-2" title={track.title}>{track.title}</div>
        <div className="text-xs text-white/50 truncate">{track.channel}</div>
      </button>

      <div className="flex items-center gap-1 mt-2">
        <button
          onClick={() => toggleFav(track)}
          className={`w-9 h-9 rounded-full text-lg hover:bg-white/10 ${isFav(track.id) ? 'text-pink' : 'text-white/60'}`}
          title="Me gusta"
        >
          {isFav(track.id) ? '♥' : '♡'}
        </button>
        <AddMenu track={track} />
        {onRemove && (
          <button onClick={onRemove} className="ml-auto w-9 h-9 rounded-full text-white/50 hover:text-pink hover:bg-white/10" title="Quitar">
            ✕
          </button>
        )}
      </div>
    </div>
  )
}
