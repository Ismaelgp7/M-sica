import { useEffect, useState } from 'react'
import Hero3D from './components/Hero3D.jsx'
import Sidebar from './components/Sidebar.jsx'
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
  const [settings, setSettings] = useState(false)
  const [navVisible, setNavVisible] = useState(false)

  useEffect(() => {
    const onScroll = () => setNavVisible(window.scrollY > window.innerHeight * 0.6)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const goStart = () => document.getElementById('app')?.scrollIntoView({ behavior: 'smooth' })

  return (
    <>
      <Hero3D onStart={goStart} />
      <div id="app" className="flex min-h-screen">
        <Sidebar view={view} setView={setView} openSettings={() => setSettings(true)} visible={navVisible} />
        <main className={`flex-1 min-w-0 px-4 md:px-8 pt-6 ${current ? 'pb-[26rem] md:pb-96' : 'pb-32'}`}>
          {view === 'home' && <HomeView setView={setView} />}
          {view === 'search' && <SearchView />}
          {view === 'artists' && <ArtistsView />}
          {view === 'favs' && <LibraryView mode="favs" />}
          {view === 'playlists' && <LibraryView mode="playlists" />}
        </main>
      </div>
      <PlayerBar />
      {settings && <SettingsModal onClose={() => setSettings(false)} />}
    </>
  )
}
