import { useLayoutEffect, useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import * as THREE from 'three'

const BARS = 32
const SPACING = 0.34

function Bars({ analyserRef, playing }) {
  const mesh = useRef()
  const levels = useRef(new Float32Array(BARS))
  const data = useRef(null)
  const silent = useRef(0)
  const dummy = useRef(new THREE.Object3D()).current

  const color = useRef(new THREE.Color()).current

  useLayoutEffect(() => {
    for (let i = 0; i < BARS; i++) mesh.current.setColorAt(i, color.setHSL(i / BARS, 1, 0.55))
    mesh.current.instanceColor.needsUpdate = true
  }, [color])

  useFrame((state, dt) => {
    const analyser = analyserRef.current
    let real = false

    if (analyser && playing) {
      if (!data.current || data.current.length !== analyser.frequencyBinCount) {
        data.current = new Uint8Array(analyser.frequencyBinCount)
      }
      analyser.getByteFrequencyData(data.current)
      let sum = 0
      for (let i = 0; i < data.current.length; i++) sum += data.current[i]
      // si el navegador bloquea el audio por CORS, el analizador devuelve ceros
      if (sum > 0) { silent.current = 0; real = true } else silent.current += dt
    }

    const t = state.clock.elapsedTime
    const useFallback = playing && !real && (!analyser || silent.current > 1)

    for (let i = 0; i < BARS; i++) {
      let target = 0.04
      if (real) {
        // reparto logarítmico: graves a la izquierda, agudos a la derecha
        const n = data.current.length * 0.75
        const a = Math.floor(Math.pow(i / BARS, 1.8) * n)
        const b = Math.max(a + 1, Math.floor(Math.pow((i + 1) / BARS, 1.8) * n))
        let s = 0
        for (let k = a; k < b; k++) s += data.current[k]
        target = Math.pow(s / (b - a) / 255, 1.3) * 2.6 + 0.04
      } else if (useFallback) {
        target = (0.35 + 0.35 * Math.sin(t * 3 + i * 0.5) * Math.sin(t * 1.3 + i * 0.2) + 0.25 * Math.sin(t * 7 + i)) * 1.4 + 0.05
      }
      const L = levels.current
      L[i] += (target - L[i]) * Math.min(1, dt * (target > L[i] ? 18 : 7))
      const h = Math.max(0.04, L[i])
      dummy.position.set((i - (BARS - 1) / 2) * SPACING, h / 2 - 0.9, 0)
      dummy.scale.set(1, h, 1)
      dummy.updateMatrix()
      mesh.current.setMatrixAt(i, dummy.matrix)
      // el color cambia a cada instante: el arcoíris se desplaza con el tiempo y las barras altas brillan más
      const hue = (t * 0.2 + (i / BARS) * 0.6 + L[i] * 0.15) % 1
      mesh.current.setColorAt(i, color.setHSL(hue, 1, 0.45 + Math.min(0.25, L[i] * 0.2)))
    }
    mesh.current.instanceMatrix.needsUpdate = true
    mesh.current.instanceColor.needsUpdate = true
  })

  return (
    <instancedMesh ref={mesh} args={[null, null, BARS]}>
      <boxGeometry args={[0.24, 1, 0.24]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  )
}

export default function Equalizer3D({ analyserRef, playing }) {
  return (
    <Canvas camera={{ position: [0, 0.4, 7.5], fov: 45 }} dpr={[1, 1.5]} gl={{ alpha: true }}>
      <group rotation={[-0.25, 0.25, 0]}>
        <Bars analyserRef={analyserRef} playing={playing} />
      </group>
    </Canvas>
  )
}
