import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(ScrollTrigger)

function Vinyl({ progress }) {
  const group = useRef()
  const spin = useRef()

  // surcos: anillos finos entre el label y el borde
  const grooves = useMemo(() => Array.from({ length: 22 }, (_, i) => 0.95 + i * 0.075), [])

  useFrame((state, dt) => {
    const p = progress.value
    spin.current.rotation.y += dt * (0.8 + p * 3)
    // el disco se inclina, se desplaza y se aleja al hacer scroll
    group.current.rotation.x = THREE.MathUtils.lerp(group.current.rotation.x, Math.PI / 2.4 - p * 1.1, 0.08)
    group.current.rotation.z = THREE.MathUtils.lerp(group.current.rotation.z, p * 0.9, 0.08)
    group.current.position.x = THREE.MathUtils.lerp(group.current.position.x, p * 3.2, 0.08)
    group.current.position.y = THREE.MathUtils.lerp(group.current.position.y, -p * 2.2, 0.08)
    group.current.position.z = THREE.MathUtils.lerp(group.current.position.z, -p * 3, 0.08)
    const t = state.clock.elapsedTime
    group.current.position.y += Math.sin(t * 1.2) * 0.002
  })

  return (
    <group ref={group} rotation={[Math.PI / 2.4, 0, 0]}>
      <group ref={spin}>
        {/* cuerpo */}
        <mesh>
          <cylinderGeometry args={[2.6, 2.6, 0.08, 128]} />
          <meshStandardMaterial color="#0b0b10" metalness={0.9} roughness={0.25} />
        </mesh>
        {/* surcos con reflejo */}
        {grooves.map((r, i) => (
          <mesh key={i} position={[0, 0.045, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[r, 0.006, 6, 128]} />
            <meshStandardMaterial color={i % 5 === 0 ? '#2a2a3a' : '#17171f'} metalness={1} roughness={0.2} />
          </mesh>
        ))}
        {/* aro neón exterior */}
        <mesh position={[0, 0.05, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[2.6, 0.035, 16, 128]} />
          <meshBasicMaterial color="#00f5d4" toneMapped={false} />
        </mesh>
        <mesh position={[0, 0.05, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.88, 0.025, 16, 96]} />
          <meshBasicMaterial color="#ff2e93" toneMapped={false} />
        </mesh>
        {/* etiqueta central */}
        <mesh position={[0, 0.05, 0]}>
          <cylinderGeometry args={[0.85, 0.85, 0.02, 64]} />
          <meshStandardMaterial color="#9b5cff" emissive="#9b5cff" emissiveIntensity={0.6} roughness={0.4} />
        </mesh>
        <mesh position={[0, 0.065, 0]}>
          <cylinderGeometry args={[0.2, 0.2, 0.02, 32]} />
          <meshStandardMaterial color="#07070c" />
        </mesh>
        <mesh position={[0.45, 0.065, 0]}>
          <cylinderGeometry args={[0.1, 0.1, 0.02, 24]} />
          <meshBasicMaterial color="#00f5d4" toneMapped={false} />
        </mesh>
      </group>
    </group>
  )
}

function Particles({ count = 400, progress }) {
  const ref = useRef()
  const positions = useMemo(() => {
    const a = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      a[i * 3] = (Math.random() - 0.5) * 18
      a[i * 3 + 1] = (Math.random() - 0.5) * 12
      a[i * 3 + 2] = (Math.random() - 0.5) * 12 - 2
    }
    return a
  }, [count])

  useFrame((_, dt) => {
    ref.current.rotation.y += dt * 0.05
    ref.current.rotation.x += dt * 0.02
    ref.current.position.y = progress.value * 3
  })

  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" count={count} array={positions} itemSize={3} />
      </bufferGeometry>
      <pointsMaterial size={0.06} color="#9b5cff" transparent opacity={0.8} sizeAttenuation depthWrite={false} />
    </points>
  )
}

export default function Hero3D({ onStart }) {
  const section = useRef()
  const progress = useRef({ value: 0 }).current

  useEffect(() => {
    const tween = gsap.to(progress, {
      value: 1,
      ease: 'none',
      scrollTrigger: { trigger: section.current, start: 'top top', end: 'bottom top', scrub: 0.6 },
    })
    const txt = gsap.to('.hero-text', {
      y: -80,
      opacity: 0,
      ease: 'none',
      scrollTrigger: { trigger: section.current, start: 'top top', end: '70% top', scrub: true },
    })
    return () => {
      tween.scrollTrigger?.kill()
      tween.kill()
      txt.scrollTrigger?.kill()
      txt.kill()
    }
  }, [progress])

  return (
    <section ref={section} className="relative h-screen w-full overflow-hidden">
      <Canvas camera={{ position: [0, 0, 7], fov: 50 }} dpr={[1, 1.75]}>
        <color attach="background" args={['#07070c']} />
        <ambientLight intensity={0.35} />
        <pointLight position={[5, 4, 4]} intensity={60} color="#00f5d4" />
        <pointLight position={[-5, -3, 3]} intensity={60} color="#ff2e93" />
        <pointLight position={[0, 5, -2]} intensity={30} color="#9b5cff" />
        <Vinyl progress={progress} />
        <Particles progress={progress} />
      </Canvas>

      <div className="hero-text pointer-events-none absolute inset-0 flex flex-col items-center justify-end pb-24 text-center px-6">
        <h1 className="text-5xl md:text-7xl font-black tracking-tight neon-text">IGP Sound</h1>
        <p className="mt-3 text-white/60 max-w-md">Tu música de YouTube, sin anuncios, con la pantalla apagada.</p>
        <button
          onClick={onStart}
          className="pointer-events-auto mt-8 px-8 py-3 rounded-full font-semibold text-black bg-neon hover:scale-105 transition"
        >
          Empezar ↓
        </button>
      </div>
    </section>
  )
}
