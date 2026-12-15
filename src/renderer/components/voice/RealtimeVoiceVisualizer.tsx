import { useReducedMotion } from 'motion/react'
import { useEffect, useRef } from 'react'

import { cn } from '@cherrystudio/ui/lib/utils'
import type { VoiceRealtimePhase } from '@shared/ai/voice'

import { advanceVoiceEnvelope, sampleAnalyserLevel, voiceBarScale, voiceVisualMode } from './voiceAudioEnvelope'

const BARS = Array.from({ length: 9 }, (_, index) => index)

interface RealtimeVoiceVisualizerProps {
  phase: VoiceRealtimePhase
  muted: boolean
  inputAnalyser?: AnalyserNode
  outputAnalyser?: AnalyserNode
}

export function RealtimeVoiceVisualizer({ phase, muted, inputAnalyser, outputAnalyser }: RealtimeVoiceVisualizerProps) {
  const reducedMotion = useReducedMotion()
  const bars = useRef<HTMLDivElement>(null)
  const mode = voiceVisualMode(phase, muted)
  const analyser = mode === 'speaking' ? outputAnalyser : mode === 'listening' ? inputAnalyser : undefined

  useEffect(() => {
    const elements = bars.current?.children
    if (!elements) return
    let state = { level: 0, peak: 0, time: 0 }
    const paint = () => {
      for (const index of BARS) {
        const bar = elements[index] as HTMLElement
        bar.style.transform = `scaleY(${voiceBarScale(mode, state, index, BARS.length)})`
      }
    }
    if (reducedMotion || mode === 'idle' || mode === 'muted') {
      state.level = 0.45
      paint()
      return
    }

    const buffer = analyser && new Uint8Array(analyser.fftSize)
    let lastTime = performance.now()
    let frame: number
    const tick = (now: number) => {
      const level = analyser && buffer ? sampleAnalyserLevel(analyser, buffer) : 0
      state = advanceVoiceEnvelope(state, (now - lastTime) / 1000, level)
      lastTime = now
      paint()
      frame = window.requestAnimationFrame(tick)
    }
    tick(lastTime)
    return () => window.cancelAnimationFrame(frame)
  }, [analyser, mode, reducedMotion])

  return (
    <div
      ref={bars}
      aria-hidden="true"
      className={cn(
        'flex h-6 shrink-0 items-center gap-0.5 text-muted-foreground',
        mode === 'speaking' && 'text-primary',
        (mode === 'muted' || mode === 'idle') && 'text-foreground-disabled'
      )}>
      {BARS.map((index) => (
        <span key={index} className="h-full w-0.75 rounded-full bg-current" />
      ))}
    </div>
  )
}
