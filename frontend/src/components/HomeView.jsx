import { useStore } from '../store.jsx'
import TrackCard from './TrackCard.jsx'

export default function HomeView({ setView }) {
  const { favs, playlists } = useStore()
  return (
    <div>
      <div className="flex items-center gap-3">
        <img src="./icon.svg" alt="" className="w-12 h-12 rounded-2xl" />
        <h1 className="text-3xl font-black neon-text">IGP Sound</h1>
      </div>
      <p className="text-white/60 mt-3">Busca una canción para empezar, o vuelve a tus favoritos.</p>
      <div className="flex gap-3 mt-5 flex-wrap">
        <button onClick={() => setView('search')} className="px-5 py-2.5 rounded-full bg-neon text-black font-semibold">⌕ Buscar música</button>
        <button onClick={() => setView('playlists')} className="px-5 py-2.5 rounded-full bg-white/10">☰ {playlists.length} playlists</button>
      </div>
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
