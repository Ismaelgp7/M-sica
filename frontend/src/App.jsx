import { useRef, useState } from 'react'
import Sidebar from './components/Sidebar.jsx'
import SearchView from './components/SearchView.jsx'
import ArtistsView from './components/ArtistsView.jsx'
import LibraryView from './components/LibraryView.jsx'
import HomeView from './components/HomeView.jsx'
import SettingsModal from './components/SettingsModal.jsx'
import { isNative } from './youtubeNative.js'
import PlayerBar from './components/PlayerBar.jsx'
import { useStore } from './store.jsx'

export default function App() {
  const { current } = useStore()
  const [view, setViewState] = useState('home')
  const [q, setQ] = useState('')
  const [settings, setSettings] = useState(false)
  const input = useRef(null)

  const setView = (v) => {
    setViewState(v)
    window.scrollTo({ top: 0 })
    if (v === 'search') setTimeout(() => input.current?.focus(), 0)
  }

  return (
    <>
      <div className="flex min-h-screen">
        <Sidebar view={view} setView={setView} openSettings={() => setSettings(true)} />
        <main className={`flex-1 min-w-0 px-4 md:px-8 ${current ? 'pb-[27rem] md:pb-96' : 'pb-28 md:pb-10'}`}>
          {/* Buscador siempre arriba */}
          <header className="sticky top-0 z-30 -mx-4 md:-mx-8 px-4 md:px-8 py-3 backdrop-blur-xl bg-[#09090b]/70 border-b border-white/10">
            <input
              ref={input}
              type="search"
              value={q}
              onChange={(e) => { setQ(e.target.value); setViewState('search') }}
              onFocus={() => setViewState('search')}
              placeholder="Busca un artista, disco o canción…"
              className="w-full max-w-2xl rounded-full bg-white/5 border border-white/10 px-5 py-2.5 outline-none focus:ring-2 ring-neon"
            />
          </header>
          <div className="pt-5">
            {view === 'home' && <HomeView setView={setView} />}
            {view === 'search' && <SearchView q={q} />}
            {view === 'artists' && <ArtistsView />}
            {view === 'favs' && <LibraryView mode="favs" />}
            {view === 'playlists' && <LibraryView mode="playlists" />}
          </div>
        </main>
      </div>
      <PlayerBar />
      {settings && !isNative && <SettingsModal onClose={() => setSettings(false)} />}
    </>
  )
}
