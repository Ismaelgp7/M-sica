import { useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { useStore } from '../store.jsx'
import { useCoverColor } from '../useCoverColor.js'

const GROOVES = Array.from({ length: 14 }, (_, i) => 0.95 + i * 0.11)

function Vinyl({ playing, color }) {
  const spin = useRef()
  const speed = useRef(0)

  useFrame((_, dt) => {
    // arranca y frena con inercia, como un tocadiscos
    speed.current += ((playing ? 2.2 : 0) - speed.current) * Math.min(1, dt * 2.5)
    spin.current.rotation.y -= speed.current * dt
  })

  return (
    <group rotation={[0.95, 0, -0.18]}>
      <group ref={spin}>
        <mesh>
          <cylinderGeometry args={[2.5, 2.5, 0.12, 96]} />
          <meshStandardMaterial color="#0c0c10" metalness={0.85} roughness={0.28} />
        </mesh>
        {GROOVES.map((r) => (
          <mesh key={r} position={[0, 0.066, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[r, 0.006, 6, 96]} />
            <meshStandardMaterial color="#26262f" metalness={1} roughness={0.25} />
          </mesh>
        ))}
        <mesh position={[0, 0.07, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[2.49, 0.035, 12, 128]} />
          <meshBasicMaterial color={color} toneMapped={false} />
        </mesh>
        <mesh position={[0, 0.07, 0]}>
          <cylinderGeometry args={[0.85, 0.85, 0.02, 64]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.45} />
        </mesh>
        {/* marca en la etiqueta para que se note el giro */}
        <mesh position={[0.5, 0.09, 0]}>
          <boxGeometry args={[0.45, 0.01, 0.1]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
        <mesh position={[0, 0.09, 0]}>
          <cylinderGeometry args={[0.11, 0.11, 0.04, 24]} />
          <meshStandardMaterial color="#09090b" />
        </mesh>
      </group>
    </group>
  )
}

export default function VinylCard() {
  const { backend, current, playing, favs, play } = useStore()
  const rgb = useCoverColor(backend, current?.thumbnail)
  const color = `rgb(${rgb})`

  return (
    <div className="glass border rounded-3xl mt-5 p-4 md:p-5 flex items-center gap-4 max-w-2xl overflow-hidden">
      <div className="w-36 h-32 md:w-52 md:h-44 shrink-0">
        <Canvas camera={{ position: [0, 0, 6.4], fov: 45 }} dpr={[1, 1.5]} gl={{ alpha: true }}>
          <ambientLight intensity={0.5} />
          <pointLight position={[4, 4, 4]} intensity={60} color="#06b6d4" />
          <pointLight position={[-4, 2, 3]} intensity={50} color="#ec4899" />
          <Vinyl playing={playing} color={color} />
        </Canvas>
      </div>
      <div className="min-w-0">
        <div className="text-xs uppercase tracking-widest text-white/50">{playing ? 'Sonando ahora' : current ? 'En pausa' : 'Tu tocadiscos'}</div>
        <div className="mt-1 font-bold line-clamp-2">{current?.title || 'Pon algo a sonar'}</div>
        <div className="text-sm text-white/50 truncate">{current?.channel}</div>
        {!current && favs.length > 0 && (
          <button
            onClick={() => play(favs[0], favs)}
            className="mt-3 px-4 py-2 rounded-full bg-neon text-black text-sm font-semibold"
          >
            ▶ Mis Me gusta
          </button>
        )}
      </div>
    </div>
  )
}
