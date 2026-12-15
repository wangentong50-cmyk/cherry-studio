import { Bot, CornerDownLeft, Hand, Keyboard, Mic, MicOff, PhoneOff, SlidersHorizontal, Square } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { type ComponentProps, type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import { Alert, Button, Input, Popover, PopoverContent, PopoverTrigger, Tooltip } from '@cherrystudio/ui'
import { cn } from '@cherrystudio/ui/lib/utils'
import {
  type ActiveRealtimeVoiceCall,
  isMediaPermissionDeniedError,
  type RealtimeMicPrimer,
  realtimeVoiceStore,
  voiceService
} from '@renderer/services/voice'
import { isMac } from '@renderer/utils/platform'
import type { VoiceRealtimeWorkStatus } from '@shared/ai/voice'
import type { VoiceErrorReason } from '@shared/ipc/errors/voice'

import { RealtimeVoiceDevices, RealtimeVoicePreferences } from './RealtimeVoiceDevices'
import { RealtimeVoiceVisualizer } from './RealtimeVoiceVisualizer'
import { formatCallDuration } from './VoiceTranscriptCard'

const WORK_STATUS_KEYS: Record<VoiceRealtimeWorkStatus, string> = {
  started: 'voice.realtime.work.started',
  queued: 'voice.realtime.work.queued',
  steered: 'voice.realtime.work.steered',
  success: 'voice.realtime.work.success',
  paused: 'voice.realtime.work.paused',
  error: 'voice.realtime.work.error'
}

const PHASE_LABELS = {
  ready: 'voice.realtime.phase.ready',
  connecting: 'voice.realtime.phase.connecting',
  listening: 'voice.realtime.phase.listening',
  thinking: 'voice.realtime.phase.thinking',
  speaking: 'voice.realtime.phase.speaking',
  interrupted: 'voice.realtime.phase.interrupted',
  reconnecting: 'voice.realtime.phase.reconnecting',
  closed: 'voice.realtime.phase.closed',
  error: 'voice.realtime.phase.error'
} as const

function realtimeErrorKey(reason?: VoiceErrorReason): string {
  switch (reason) {
    case 'unauthorized':
    case 'invalid_request':
      return 'settings.voice.status.check_provider'
    case 'unsupported':
    case 'model_required':
      return 'settings.voice.status.cloud_model_unavailable'
    case 'microphone_permission':
      return 'settings.voice.status.microphone_permission'
    case 'microphone_unavailable':
      return 'settings.voice.status.microphone_unavailable'
    case 'microphone_unreadable':
      return 'settings.voice.status.microphone_unreadable'
    case 'recording_failed':
      return 'settings.voice.status.recording_failed'
    default:
      return 'settings.voice.status.operation_failed'
  }
}

function RealtimeControl({ label, className, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Tooltip asChild content={props['aria-keyshortcuts'] ? `${label} (${isMac ? 'Option' : 'Alt'}+M)` : label}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={label}
        className={cn('rounded-full text-muted-foreground', className)}
        {...props}
      />
    </Tooltip>
  )
}

export interface RealtimeVoiceDockProps {
  call: ActiveRealtimeVoiceCall
  className?: string
  isStreaming?: boolean
  stop?: () => Promise<void>
}

export function RealtimeVoiceDock({ call, className, isStreaming, stop }: RealtimeVoiceDockProps) {
  const { t } = useTranslation()
  const reducedMotion = Boolean(useReducedMotion())
  const { controller, handingOff, handedOffTurnCount, busy } = call
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const { phase, supportsWork, workState, muted } = snapshot

  const [changingDevice, setChangingDevice] = useState(false)
  const [micPrimer, setMicPrimer] = useState<RealtimeMicPrimer>()
  const [actionFailed, setActionFailed] = useState(false)
  const [textOpen, setTextOpen] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [elapsed, setElapsed] = useState(() => Math.max(0, Math.floor((Date.now() - call.startedAt) / 1000)))
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const active = phase === 'listening' || phase === 'speaking' || phase === 'thinking' || phase === 'interrupted'
  const canInterrupt = phase === 'speaking' || phase === 'thinking'
  const running = active || phase === 'connecting' || phase === 'reconnecting'
  const primer = micPrimer ?? call.primer

  useEffect(() => {
    setElapsed(Math.max(0, Math.floor((Date.now() - call.startedAt) / 1000)))
    if (!running) return
    const timer = window.setInterval(
      () => setElapsed(Math.max(0, Math.floor((Date.now() - call.startedAt) / 1000))),
      1000
    )
    return () => window.clearInterval(timer)
  }, [call.startedAt, running])

  async function perform(operation: () => Promise<unknown>, checkMicrophonePermission = false) {
    setActionFailed(false)
    try {
      await operation()
      return true
    } catch (error) {
      if (checkMicrophonePermission && isMediaPermissionDeniedError(error)) setMicPrimer({ denied: true })
      else setActionFailed(true)
      return false
    }
  }

  function continuePrimer(activePrimer: RealtimeMicPrimer) {
    if (activePrimer.denied) {
      setMicPrimer(undefined)
      void realtimeVoiceStore.retryMicStart(call.id)
    } else {
      void realtimeVoiceStore.continueMicPrimer(call.id)
    }
  }

  async function selectDevice(kind: 'input' | 'output', id: string | null) {
    setChangingDevice(true)
    const apply = () => (kind === 'input' ? controller.setMicrophoneDevice(id) : controller.setOutputDevice(id))
    if (!active || (await perform(apply, kind === 'input'))) {
      realtimeVoiceStore.selectDevice(call.id, kind, id)
    }
    if (mounted.current) setChangingDevice(false)
  }

  useEffect(() => {
    if (!active) return
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return
      if (!event.altKey || event.ctrlKey || event.metaKey || event.code !== 'KeyM') return
      if (
        event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"]')
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      controller.setMuted(!muted)
    }
    window.addEventListener('keydown', onWindowKeyDown)
    return () => window.removeEventListener('keydown', onWindowKeyDown)
  }, [active, controller, muted])

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!active || !text.trim() || sending) return
    setSending(true)
    if (await perform(() => controller.sendText(text))) setText('')
    if (mounted.current) setSending(false)
  }

  async function handOff() {
    setActionFailed(false)
    const accepted = await realtimeVoiceStore.handOff(call.id).catch(() => false)
    if (mounted.current && !accepted) setActionFailed(true)
  }

  const errorReason = call.startError ?? snapshot.error
  const displayPhase = phase === 'idle' ? (primer ? 'ready' : errorReason ? 'error' : 'connecting') : phase
  const phaseLabel = t(muted && phase === 'listening' ? 'voice.realtime.muted' : PHASE_LABELS[displayPhase])
  const settingsLabel = t('voice.realtime.settings')
  const sent = handedOffTurnCount === snapshot.turns.length
  const work = supportsWork ? workState?.status : undefined
  const voiceWork = work === 'started' || work === 'queued' || work === 'steered'
  const workStatus = voiceWork ? work : isStreaming ? 'started' : work === 'paused' ? work : undefined
  const stopWork = voiceWork ? () => controller.stopWork() : isStreaming ? stop : undefined
  const showError = actionFailed || (errorReason && !primer)
  const expanded = Boolean(primer || showError || textOpen)

  return (
    <motion.div
      data-composer-viewport-inset-target=""
      role="region"
      aria-label={t('settings.voice.realtime.title')}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.repeat || event.nativeEvent.isComposing || !textOpen) return
        // Portalled selects and the settings popover dismiss themselves first.
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        event.preventDefault()
        event.stopPropagation()
        setTextOpen(false)
      }}
      initial={reducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 460, damping: 34, mass: 0.85 }}
      className={cn(
        'pointer-events-auto @container mx-auto w-full max-w-3xl min-w-0 border border-border bg-card text-foreground shadow-md',
        expanded ? 'rounded-2xl' : 'rounded-full',
        className
      )}>
      <div className="flex h-13.5 items-center justify-between gap-1 px-2 @sm:gap-2 @sm:pl-4 @lg:gap-4">
        <div className="flex min-w-0 items-center gap-1 @sm:gap-2">
          <RealtimeVoiceVisualizer
            phase={displayPhase === 'ready' ? 'idle' : displayPhase}
            muted={muted}
            inputAnalyser={snapshot.inputAnalyser}
            outputAnalyser={snapshot.outputAnalyser}
          />
          <span
            role="status"
            className="truncate text-sm font-medium"
            title={phase === 'reconnecting' ? t('voice.realtime.reconnecting') : phaseLabel}>
            {phaseLabel}
          </span>
          <span role="timer" className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {formatCallDuration(elapsed)}
          </span>
          {canInterrupt && (
            <RealtimeControl
              label={t('voice.realtime.interrupt')}
              size="icon-sm"
              onClick={() => void perform(() => controller.interrupt())}>
              <Hand />
            </RealtimeControl>
          )}
        </div>
        {workStatus && (
          <div className="flex shrink-0 items-center gap-1 rounded-full bg-background-subtle px-2 py-1 text-xs @lg:min-w-0 @lg:shrink">
            <Tooltip asChild content={t(WORK_STATUS_KEYS[workStatus])}>
              <span role="status" className="flex min-w-0 items-center gap-1.5">
                <Bot aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="sr-only @lg:not-sr-only @lg:truncate">{t(WORK_STATUS_KEYS[workStatus])}</span>
              </span>
            </Tooltip>
            {stopWork && (
              <RealtimeControl
                label={t('voice.realtime.work.stop')}
                size="icon-sm"
                className="-my-1 -mr-1"
                onClick={() => void perform(stopWork)}>
                <Square className="size-3 fill-current" />
              </RealtimeControl>
            )}
          </div>
        )}
        <div className="flex shrink-0 items-center @sm:gap-1">
          <RealtimeControl
            label={t(muted ? 'voice.realtime.unmute' : 'voice.realtime.mute')}
            aria-keyshortcuts="Alt+M"
            aria-pressed={muted}
            className={muted ? 'bg-warning-subtle text-warning-subtle-foreground' : undefined}
            disabled={!running}
            onClick={() => controller.setMuted(!muted)}>
            {muted ? <MicOff /> : <Mic />}
          </RealtimeControl>
          <RealtimeControl
            label={t('voice.realtime.text')}
            variant={textOpen ? 'secondary' : 'ghost'}
            aria-expanded={textOpen}
            onClick={() => setTextOpen((previous) => !previous)}>
            <Keyboard />
          </RealtimeControl>
          <Popover>
            <Tooltip asChild content={settingsLabel}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={settingsLabel}
                  className="rounded-full text-muted-foreground data-[state=open]:bg-accent">
                  <SlidersHorizontal />
                </Button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent
              aria-label={settingsLabel}
              align="end"
              side="top"
              className="grid max-h-(--radix-popover-content-available-height) w-80 gap-3 overflow-y-auto">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{call.modelName}</div>
                <div className="truncate text-xs text-muted-foreground">{call.providerName}</div>
              </div>
              <div role="group" aria-label={t('voice.realtime.devices')} className="grid min-w-0 gap-3">
                <RealtimeVoiceDevices
                  input={call.options.microphoneDeviceId ?? null}
                  output={call.options.outputDeviceId ?? null}
                  disabled={changingDevice || busy || phase === 'connecting' || phase === 'reconnecting'}
                  onSelect={(kind, id) => void selectDevice(kind, id)}
                />
              </div>
              <RealtimeVoicePreferences compact savePreference={(write) => void perform(write)} />
              <p className="text-xs text-muted-foreground">{t('settings.voice.realtime.next_call')}</p>
              {supportsWork && workState && (workState.summary || work === 'success' || work === 'error') && (
                <div className="text-xs text-muted-foreground">
                  {t(WORK_STATUS_KEYS[workState.status])}
                  {workState.summary && <p className="mt-1 line-clamp-2">{workState.summary}</p>}
                </div>
              )}
              {supportsWork && snapshot.turns.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={handingOff || sent}
                  onClick={() => void handOff()}>
                  {t(sent ? 'voice.realtime.work.sent' : 'voice.realtime.work.send_to_session')}
                </Button>
              )}
            </PopoverContent>
          </Popover>
          <RealtimeControl
            label={t('voice.realtime.end')}
            variant="destructive"
            className="ml-1 text-destructive-foreground"
            onClick={() => void realtimeVoiceStore.endCall(call.topicId)}>
            <PhoneOff />
          </RealtimeControl>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.18, ease: 'easeOut' }}
            className="overflow-hidden">
            <div className="grid gap-2 px-3 pt-1 pb-3">
              {showError && (
                <Alert
                  role="alert"
                  type="error"
                  description={
                    call.startError && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void realtimeVoiceStore.retryMicStart(call.id)}>
                        {t('common.retry')}
                      </Button>
                    )
                  }
                  message={t(
                    errorReason && !primer ? realtimeErrorKey(errorReason) : 'settings.voice.status.operation_failed'
                  )}
                />
              )}

              {primer && (
                <Alert
                  role="status"
                  type={primer.denied ? 'warning' : 'info'}
                  message={t(
                    primer.denied
                      ? 'voice.realtime.permission.microphone.denied'
                      : 'voice.realtime.permission.microphone.primer'
                  )}
                  description={
                    <div className="mt-2 flex flex-wrap gap-2">
                      {primer.denied && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void perform(() => voiceService.openMicrophoneSettings())}>
                          {t('settings.screenshot.permission.open_settings')}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant={primer.denied ? 'ghost' : 'outline'}
                        disabled={busy}
                        onClick={() => continuePrimer(primer)}>
                        {t(primer.denied ? 'common.retry' : 'voice.realtime.permission.continue')}
                      </Button>
                    </div>
                  }
                />
              )}

              {textOpen && (
                <form onSubmit={(event) => void send(event)} className="relative flex gap-2">
                  <Input
                    autoFocus
                    aria-label={t('voice.realtime.text')}
                    placeholder={t('voice.realtime.text')}
                    value={text}
                    maxLength={10_000}
                    readOnly={sending}
                    onChange={(event) => setText(event.target.value)}
                  />
                  <Button disabled={!active || !text.trim() || sending} type="submit" size="sm">
                    <CornerDownLeft />
                    {t('chat.input.send')}
                  </Button>
                </form>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
