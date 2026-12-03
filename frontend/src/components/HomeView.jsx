import { useStore } from '../store.jsx'
import TrackCard from './TrackCard.jsx'
import VinylCard from './VinylCard.jsx'
import { useGet } from '../hooks.js'
import { api } from '../youtubeNative.js'

export default function HomeView({ setView }) {
  const { favs, playlists, lastPlayed, backend } = useStore()
  const recs = useGet(lastPlayed ? () => api.recommend(lastPlayed.id) : null, [lastPlayed?.id, backend], 0)
  return (
    <div>
      <div className="flex items-center gap-3">
        <img src="./icon.svg" alt="" className="w-12 h-12 rounded-2xl" />
        <h1 className="text-3xl font-black neon-text">IGP Sound</h1>
      </div>
      <VinylCard />
      <div className="flex gap-3 mt-5 flex-wrap">
        <button onClick={() => setView('search')} className="px-5 py-2.5 rounded-full bg-neon text-black font-semibold">⌕ Buscar música</button>
        <button onClick={() => setView('playlists')} className="px-5 py-2.5 rounded-full glass border">☰ {playlists.length} playlists</button>
      </div>
      {lastPlayed && (
        <>
          <h2 className="text-xl font-bold mt-8">Porque escuchaste {lastPlayed.title}</h2>
          {recs.loading && <p className="mt-3 text-white/60">Buscando recomendaciones…</p>}
          {recs.error && <p className="mt-3 text-pink">{recs.error}</p>}
          <div className="grid gap-4 mt-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
            {(recs.data || []).slice(0, 8).map((t) => (
              <TrackCard key={t.id} track={t} list={recs.data} />
            ))}
          </div>
        </>
      )}
      {favs.length > 0 && (
        <>
          <h2 className="text-xl font-bold mt-8">Tus Me gusta</h2>
          <div className="grid gap-4 mt-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
            {favs.slice(0, 8).map((t) => (
              <TrackCard key={t.id} track={t} list={favs} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
