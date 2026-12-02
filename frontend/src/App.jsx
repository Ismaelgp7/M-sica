import { useState } from 'react'
import Sidebar from './components/Sidebar.jsx'
import TopBar from './components/TopBar.jsx'
import AmbientGlow from './components/AmbientGlow.jsx'
import SearchView from './components/SearchView.jsx'
import ArtistsView from './components/ArtistsView.jsx'
import LibraryView from './components/LibraryView.jsx'
import HomeView from './components/HomeView.jsx'
import SettingsModal from './components/SettingsModal.jsx'
import PlayerBar from './components/PlayerBar.jsx'
import { useStore } from './store.jsx'

export default function App() {
  const { current } = useStore()
  const [view, setView] = useState('home')
  const [query, setQuery] = useState('')
  const [settings, setSettings] = useState(false)

  return (
    <div className="relative min-h-screen bg-[#09090b] text-zinc-100">
      <AmbientGlow />
      <div className="relative z-10 flex min-h-screen">
        <Sidebar view={view} setView={setView} openSettings={() => setSettings(true)} />
        <div className="min-w-0 flex-1">
          <TopBar query={query} setQuery={setQuery} goSearch={() => setView('search')} openSettings={() => setSettings(true)} />
          <main className={`px-4 pt-5 md:px-8 ${current ? 'pb-[30rem] md:pb-96' : 'pb-32'}`}>
            {view === 'home' && <HomeView setView={setView} />}
            {view === 'search' && <SearchView query={query} />}
            {view === 'artists' && <ArtistsView />}
            {view === 'favs' && <LibraryView mode="favs" />}
            {view === 'playlists' && <LibraryView mode="playlists" />}
          </main>
        </div>
      </div>
      <PlayerBar />
      {settings && <SettingsModal onClose={() => setSettings(false)} />}
    </div>
  )
}
