import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import { useOptionalMessageRenderConfig } from '@renderer/components/chat/messages/MessageListProvider'
import { type ActiveRealtimeVoiceCall, useActiveRealtimeVoice } from '@renderer/services/voice'

import { VoiceBubble } from './VoiceTranscriptCard'

const SPRING_TRANSITION = {
  type: 'spring',
  stiffness: 420,
  damping: 30,
  mass: 0.85
} as const

function ActiveVoiceLiveFeed({
  call,
  onTranscriptUpdate
}: {
  call: ActiveRealtimeVoiceCall
  onTranscriptUpdate?: () => void
}) {
  const { t } = useTranslation()
  const reducedMotion = Boolean(useReducedMotion())
  const { fontSize, messageFont } = useOptionalMessageRenderConfig()
  const snapshot = useSyncExternalStore(call.controller.subscribe, call.controller.getSnapshot)
  const { turns, userTranscript, assistantTranscript } = snapshot
  const bubbles = [
    ...turns,
    ...(userTranscript ? [{ id: 'draft-user', role: 'user' as const, text: userTranscript, streaming: true }] : []),
    ...(assistantTranscript
      ? [{ id: 'draft-assistant', role: 'assistant' as const, text: assistantTranscript, streaming: true }]
      : [])
  ]

  useEffect(() => {
    onTranscriptUpdate?.()
  }, [assistantTranscript, onTranscriptUpdate, turns.length, userTranscript])

  return (
    <div
      role="log"
      aria-live="polite"
      aria-label={t('voice.realtime.transcript')}
      className="flex flex-col gap-4 py-4"
      style={{ fontSize, fontFamily: messageFont === 'serif' ? 'var(--font-family-serif)' : 'var(--font-family)' }}>
      <AnimatePresence initial={false}>
        {bubbles.length === 0 && (
          <motion.div key="empty-hint" exit={{ opacity: 0 }} className="mx-auto text-sm text-muted-foreground">
            {t('voice.realtime.transcript_empty')}
          </motion.div>
        )}
        {bubbles.map(({ id, ...bubble }) => (
          <motion.div
            key={id}
            layout={reducedMotion ? false : 'position'}
            initial={reducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reducedMotion ? { duration: 0 } : SPRING_TRANSITION}>
            <VoiceBubble {...bubble} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}

export function RealtimeVoiceLiveMessages({
  topicId,
  onTranscriptUpdate
}: {
  topicId: string
  onTranscriptUpdate?: () => void
}) {
  const activeCall = useActiveRealtimeVoice(topicId)
  if (!activeCall) return null
  return <ActiveVoiceLiveFeed call={activeCall} onTranscriptUpdate={onTranscriptUpdate} />
}
