import { useStore } from '../store.jsx'

// Halo de luz suave detrás del reproductor. El color sale de la carátula que suena
// y cambia con una transición lenta; solo se ve cuando hay una canción.
export default function AmbientGlow() {
  const { current, accent, playing } = useStore()
  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 bottom-0 z-0 h-[75vh] overflow-hidden">
      <div
        className="absolute left-1/2 bottom-[-18vh] h-[55vh] w-[130vw] -translate-x-1/2 rounded-full blur-[110px] transition-[background-color,opacity] duration-[1500ms]"
        style={{ backgroundColor: accent, opacity: current ? (playing ? 0.45 : 0.28) : 0 }}
      />
      <div
        className="absolute left-[15%] bottom-[-8vh] h-[30vh] w-[45vw] rounded-full blur-[90px] transition-[background-color,opacity] duration-[2000ms]"
        style={{ backgroundColor: accent, opacity: current ? 0.18 : 0 }}
      />
    </div>
  )
}
