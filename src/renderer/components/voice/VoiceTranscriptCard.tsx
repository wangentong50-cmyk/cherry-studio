import { AudioLines, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge, Button } from '@cherrystudio/ui'
import { cn } from '@cherrystudio/ui/lib/utils'
import { type CherryTextMeta, CherryTextMetaSchema } from '@shared/data/types/uiParts'

type Transcript = NonNullable<CherryTextMeta['voiceTranscript']>

export function isValidVoiceTranscript(text: string, voiceTranscript: Transcript): boolean {
  if (!CherryTextMetaSchema.safeParse({ voiceTranscript }).success) return false
  const { turns } = voiceTranscript
  return (
    turns.length > 0 &&
    turns.every(
      ({ start, end }, index) =>
        end <= text.length && (!index || start >= turns[index - 1].end) && text.slice(start, end).isWellFormed()
    )
  )
}

export function formatCallDuration(seconds: number): string {
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600))
  return parts.map((part) => String(part).padStart(2, '0')).join(':')
}

export function VoiceBubble({
  role,
  text,
  interrupted,
  streaming
}: {
  role: 'user' | 'assistant'
  text: string
  interrupted?: boolean
  streaming?: boolean
}) {
  const { t } = useTranslation()
  const isUser = role === 'user'
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', isUser ? 'ml-auto max-w-[85%] items-end' : 'items-start')}>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {!isUser && <AudioLines aria-hidden className="size-3.5" />}
        {t(isUser ? 'voice.realtime.speaker.user' : 'voice.realtime.speaker.assistant')}
        {interrupted && <Badge variant="outline">{t('voice.realtime.phase.interrupted')}</Badge>}
        {streaming && <span aria-hidden className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse" />}
      </div>
      <div
        className={cn(
          'max-w-full leading-relaxed whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]',
          isUser && 'rounded-[10px] bg-(--chat-user) px-4 py-2.5'
        )}>
        {text}
      </div>
    </div>
  )
}

export function VoiceTranscriptCard({ text, transcript }: { text: string; transcript: Transcript }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const { turns, durationMs, modelName } = transcript
  const preview = turns
    .slice(0, 2)
    .map(({ start, end }) => text.slice(start, end))
    .join(' · ')

  return (
    <div className="my-2 min-w-0 rounded-xl border border-border bg-card text-card-foreground">
      <Button
        type="button"
        variant="ghost"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="flex h-auto w-full flex-col items-stretch gap-1.5 rounded-xl px-4 py-3 text-left">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <AudioLines aria-hidden />
          <span className="font-medium">{t('voice.realtime.call')}</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatCallDuration(Math.floor(durationMs / 1000))}
          </span>
          <Badge className="tabular-nums">{t('voice.realtime.turns', { count: turns.length })}</Badge>
          {modelName && <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{modelName}</span>}
          <ChevronDown
            aria-hidden
            className={cn('ml-auto motion-safe:transition-transform', expanded && 'rotate-180')}
          />
        </span>
        {!expanded && (
          <span className="line-clamp-2 text-sm whitespace-normal text-muted-foreground [overflow-wrap:anywhere]">
            {preview}
          </span>
        )}
      </Button>
      {expanded && (
        <div className="flex flex-col gap-4 border-t border-border-subtle p-4">
          {turns.map(({ start, end, role, interrupted }) => (
            <VoiceBubble key={start} role={role} text={text.slice(start, end)} interrupted={interrupted} />
          ))}
        </div>
      )}
    </div>
  )
}
