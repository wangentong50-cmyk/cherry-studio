import { MockUsePreferenceUtils } from '@test-mocks/renderer/usePreference'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { RealtimeVoiceSnapshot } from '@renderer/services/voice'
import { realtimeVoiceStore, useActiveRealtimeVoice } from '@renderer/services/voice'
import type * as VoiceServiceModule from '@renderer/services/voice/VoiceService'

import { RealtimeVoiceDock } from '../RealtimeVoiceDock'
import { RealtimeVoiceLiveMessages } from '../RealtimeVoiceLiveMessages'
import { advanceVoiceEnvelope, sampleAnalyserLevel, voiceBarScale } from '../voiceAudioEnvelope'

vi.unmock('@cherrystudio/ui')

const initial: RealtimeVoiceSnapshot = {
  phase: 'idle',
  supportsWork: false,
  muted: false,
  outputDeviceId: null,
  turns: [],
  userTranscript: '',
  assistantTranscript: ''
}

const runtime = vi.hoisted(() => ({
  start: vi.fn(async () => {}),
  end: vi.fn(async () => ({})),
  setMuted: vi.fn(),
  setOutput: vi.fn(async () => {}),
  setMicrophone: vi.fn(async () => {}),
  interrupt: vi.fn(async () => {}),
  sendText: vi.fn(async () => {}),
  handOffToAgent: vi.fn(async () => true),
  stopWork: vi.fn(async () => {})
}))
const hoisted = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  let state: RealtimeVoiceSnapshot = {
    phase: 'idle',
    supportsWork: false,
    muted: false,
    outputDeviceId: null,
    turns: [],
    userTranscript: '',
    assistantTranscript: ''
  }
  class FakeController {
    subscribe = (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
    getSnapshot = () => state
    start = runtime.start
    end = runtime.end
    setMuted = runtime.setMuted
    setOutputDevice = runtime.setOutput
    setMicrophoneDevice = runtime.setMicrophone
    interrupt = runtime.interrupt
    sendText = runtime.sendText
    handOffToAgent = runtime.handOffToAgent
    stopWork = runtime.stopWork
  }
  return {
    FakeController,
    listeners,
    setState(next: RealtimeVoiceSnapshot) {
      state = next
    },
    getState: () => state
  }
})
const media = vi.hoisted(() => ({
  micStatus: vi.fn(async () => 'granted'),
  openMicSettings: vi.fn(async () => {})
}))
const toastMocks = vi.hoisted(() => ({ error: vi.fn() }))

function update(patch: Partial<RealtimeVoiceSnapshot>) {
  act(() => {
    hoisted.setState({ ...hoisted.getState(), ...patch })
    for (const listener of hoisted.listeners) listener()
  })
}

vi.mock('@renderer/services/voice/RealtimeVoiceController', () => ({
  RealtimeVoiceController: hoisted.FakeController
}))
vi.mock('@renderer/services/voice/VoiceService', async (importOriginal) => {
  const original = await importOriginal<typeof VoiceServiceModule>()
  return {
    ...original,
    voiceService: {
      getMicrophoneStatus: media.micStatus,
      openMicrophoneSettings: media.openMicSettings
    }
  }
})
vi.mock('@renderer/services/toast', () => ({ toast: { error: toastMocks.error } }))

const topicId = 'agent-session:sess-1'
const options = { topicId, modelId: 'openai::gpt-realtime' as const }

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  return () => scroll.mockRestore()
})

beforeEach(() => {
  MockUsePreferenceUtils.resetMocks()
  realtimeVoiceStore.resetForTest()
  hoisted.setState(initial)
  hoisted.listeners.clear()
  for (const mock of Object.values(runtime)) mock.mockClear()
  runtime.start.mockImplementation(async () => update({ phase: 'listening' }))
  for (const mock of Object.values(media)) mock.mockClear()
  toastMocks.error.mockClear()
  media.micStatus.mockResolvedValue('granted')
})

function DockHost({ id = topicId }: { id?: string }) {
  const active = useActiveRealtimeVoice(id)
  return active ? <RealtimeVoiceDock call={active} /> : null
}

async function openDockSession(callTopicId = topicId) {
  const user = userEvent.setup()
  const onTranscriptUpdate = vi.fn()
  await realtimeVoiceStore.openCall({
    topicId: callTopicId,
    modelName: 'Gemini Live',
    providerName: 'Google',
    options: { ...options, topicId: callTopicId }
  })
  const call = realtimeVoiceStore.getSnapshot()!
  const result = render(
    <>
      <RealtimeVoiceLiveMessages topicId={callTopicId} onTranscriptUpdate={onTranscriptUpdate} />
      <DockHost id={callTopicId} />
    </>
  )
  await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(screen.getByRole('region', { name: 'Realtime conversation' })).toBeVisible())
  return { user, onTranscriptUpdate, call, ...result }
}

describe('voiceAudioEnvelope', () => {
  it('responds to input levels with a quicker attack than release and a stronger center', () => {
    const idle = { level: 0, peak: 0, time: 0 }
    const attack = advanceVoiceEnvelope(idle, 0.05, 1)
    const release = advanceVoiceEnvelope(attack, 0.05, 0)
    expect(attack.level).toBeGreaterThan(0.5)
    expect(release.level).toBeGreaterThan(0.4)
    expect(release.peak).toBeGreaterThanOrEqual(release.level)
    expect(voiceBarScale('listening', attack, 4, 9)).toBeGreaterThan(voiceBarScale('listening', attack, 0, 9))
    expect(voiceBarScale('speaking', idle, 4, 9)).toBeGreaterThan(voiceBarScale('listening', idle, 4, 9))

    const fakeAnalyser = {
      fftSize: 8,
      getByteTimeDomainData(target: Uint8Array) {
        target.fill(192)
      }
    } as unknown as AnalyserNode
    expect(sampleAnalyserLevel(fakeAnalyser, new Uint8Array(8))).toBeGreaterThan(0.5)
  })
})

describe('RealtimeVoiceDock and RealtimeVoiceLiveMessages', () => {
  it('mounts inline without a modal dialog, streams live turns into the message list, and supports agent work actions', async () => {
    const { user, onTranscriptUpdate, unmount } = await openDockSession()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Realtime conversation' })).toBeVisible()
    expect(screen.getByRole('timer')).toBeVisible()

    update({
      phase: 'speaking',
      supportsWork: true,
      workState: { status: 'started', summary: 'Running test suite' },
      turns: [{ id: 't-1', role: 'user', text: 'Run the test suite and check lint', timestamp: 1 }],
      userTranscript: 'Wait',
      assistantTranscript: 'I started the tests for you'
    })

    const log = screen.getByRole('log', { name: 'Live transcript' })
    expect(log).toHaveTextContent('Run the test suite and check lint')
    expect(log).toHaveTextContent('Wait')
    expect(log).toHaveTextContent('I started the tests for you')
    expect(onTranscriptUpdate).toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Stop the active run and cancel queued tasks' }))
    expect(runtime.stopWork).toHaveBeenCalledOnce()
    update({ workState: { status: 'paused' } })
    expect(screen.getByText('Agent task stopped')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Stop the active run and cancel queued tasks' })
    ).not.toBeInTheDocument()

    expect(screen.queryByRole('button', { name: 'Send to session' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Call settings' }))
    runtime.handOffToAgent.mockResolvedValueOnce(false)
    await user.click(screen.getByRole('button', { name: 'Send to session' }))
    expect(runtime.handOffToAgent).toHaveBeenCalledTimes(1)
    const dock = screen.getByRole('region', { name: 'Realtime conversation' })
    await waitFor(() => expect(within(dock).getByRole('alert')).toBeVisible())
    expect(screen.getByRole('button', { name: 'Send to session' })).toBeEnabled()

    runtime.handOffToAgent.mockResolvedValueOnce(true)
    await user.click(screen.getByRole('button', { name: 'Send to session' }))
    expect(await screen.findByRole('button', { name: 'Sent to session' })).toBeDisabled()
    unmount()
    render(<DockHost />)
    await user.click(screen.getByRole('button', { name: 'Call settings' }))
    expect(screen.getByRole('button', { name: 'Sent to session' })).toBeDisabled()
  })

  it('uses only the current speaker’s audio, even while the microphone is muted', async () => {
    await openDockSession()
    const input = { fftSize: 8, getByteTimeDomainData: vi.fn() }
    const output = { fftSize: 8, getByteTimeDomainData: vi.fn() }
    update({ inputAnalyser: input as unknown as AnalyserNode, outputAnalyser: output as unknown as AnalyserNode })
    await waitFor(() => expect(input.getByteTimeDomainData).toHaveBeenCalled())
    expect(output.getByteTimeDomainData).not.toHaveBeenCalled()
    input.getByteTimeDomainData.mockClear()
    update({ phase: 'speaking', muted: true })
    await waitFor(() => expect(output.getByteTimeDomainData).toHaveBeenCalled())
    expect(input.getByteTimeDomainData).not.toHaveBeenCalled()
  })

  it('only mutes on Alt+M in an active call outside editing and composition', async () => {
    const { user } = await openDockSession()
    const shortcut = { altKey: true, code: 'KeyM', key: 'µ' }
    update({ phase: 'reconnecting' })
    fireEvent.keyDown(document.body, shortcut)
    expect(screen.getByText('Reconnecting')).toBeVisible()
    update({ phase: 'speaking' })
    await user.keyboard('m ')
    for (const guard of [{ ctrlKey: true }, { metaKey: true }, { repeat: true }, { isComposing: true }]) {
      fireEvent.keyDown(document.body, { ...shortcut, ...guard })
    }
    expect(runtime.setMuted).not.toHaveBeenCalled()
    expect(runtime.interrupt).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, shortcut)
    expect(runtime.setMuted).toHaveBeenCalledWith(true)
    update({ muted: true })
    expect(screen.getByText('Speaking')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Unmute microphone' })).toBeVisible()
    fireEvent.keyDown(document.body, shortcut)
    expect(runtime.setMuted).toHaveBeenLastCalledWith(false)
    await user.click(screen.getByRole('button', { name: 'Interrupt response' }))
    expect(runtime.interrupt).toHaveBeenCalledOnce()
    await user.click(screen.getByRole('button', { name: 'Type a message' }))
    fireEvent.keyDown(screen.getByRole('textbox'), shortcut)
    expect(runtime.setMuted).toHaveBeenCalledTimes(2)
  })

  it('closes settings and text in order with Escape and ends only on explicit hangup', async () => {
    const { user } = await openDockSession()
    await user.click(screen.getByRole('button', { name: 'Type a message' }))
    await user.type(screen.getByRole('textbox'), 'Hold on{Enter}')
    expect(runtime.sendText).toHaveBeenCalledWith('Hold on')
    await user.click(screen.getByRole('button', { name: 'Call settings' }))
    expect(screen.getByRole('dialog')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Call settings' })).toHaveFocus())
    expect(screen.getByRole('textbox')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Type a message' })).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument())
    await user.keyboard('{Escape}')
    expect(runtime.end).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'End conversation' }))
    await waitFor(() => expect(runtime.end).toHaveBeenCalledOnce())
    expect(realtimeVoiceStore.getSnapshot()).toBeUndefined()
  })

  it('switches devices immediately and saves language and sensitivity for the next call', async () => {
    const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    const pointerCapture = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'hasPointerCapture')
    const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
    Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', { configurable: true, value: () => false })
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })
    const devices = Object.assign(new EventTarget(), {
      enumerateDevices: async () => [
        { kind: 'audioinput', deviceId: 'headset-mic', label: 'Headset microphone' },
        { kind: 'audiooutput', deviceId: 'speakers', label: 'Desk speakers' }
      ]
    })
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: devices })
    try {
      const { user } = await openDockSession()
      await user.click(screen.getByRole('button', { name: 'Call settings' }))
      await user.click(await screen.findByRole('combobox', { name: 'Microphone' }))
      await user.click(await screen.findByRole('option', { name: 'Headset microphone' }))
      expect(runtime.setMicrophone).toHaveBeenCalledWith('headset-mic')

      await user.click(screen.getByRole('combobox', { name: 'Audio output' }))
      await user.click(await screen.findByRole('option', { name: 'Desk speakers' }))
      expect(runtime.setOutput).toHaveBeenCalledWith('speakers')
      await user.click(screen.getByRole('combobox', { name: 'Call language' }))
      await user.click(screen.getByRole('option', { name: 'Automatic detection' }))
      await user.click(screen.getByRole('combobox', { name: 'Voice activity sensitivity' }))
      await user.click(screen.getByRole('option', { name: 'Low' }))
      expect(MockUsePreferenceUtils.getPreferenceValue('feature.voice.realtime.language')).toBe('auto')
      expect(MockUsePreferenceUtils.getPreferenceValue('feature.voice.realtime.vad_eagerness')).toBe('low')
      expect(runtime.start).toHaveBeenCalledOnce()
      expect(realtimeVoiceStore.getSnapshot()?.options).toMatchObject({
        microphoneDeviceId: 'headset-mic',
        outputDeviceId: 'speakers'
      })
    } finally {
      if (previous) Object.defineProperty(navigator, 'mediaDevices', previous)
      else Reflect.deleteProperty(navigator, 'mediaDevices')
      if (pointerCapture) Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', pointerCapture)
      else Reflect.deleteProperty(HTMLElement.prototype, 'hasPointerCapture')
      if (scrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoView)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  })

  it('shows OS permission primer and Settings recovery for microphone access', async () => {
    media.micStatus.mockResolvedValueOnce('not-determined')
    runtime.start.mockRejectedValueOnce({ reason: 'microphone_permission' })

    const user = userEvent.setup()
    await realtimeVoiceStore.openCall({
      topicId,
      modelName: 'Gemini Live',
      providerName: 'Google',
      options
    })
    render(<DockHost />)
    await waitFor(() => expect(screen.getByText(/Allow microphone access in the system prompt/)).toBeVisible())
    expect(runtime.start).not.toHaveBeenCalled()

    act(() => realtimeVoiceStore.selectDevice(realtimeVoiceStore.getSnapshot()!.id, 'input', 'primer-mic'))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(runtime.start).toHaveBeenCalledWith(expect.objectContaining({ microphoneDeviceId: 'primer-mic' }))
    await waitFor(() => expect(realtimeVoiceStore.getSnapshot()?.primer).toEqual({ denied: true }))
    await waitFor(() => expect(screen.getByText(/Microphone access is blocked/)).toBeVisible())
    await user.click(screen.getByRole('button', { name: 'Open System Settings' }))
    expect(media.openMicSettings).toHaveBeenCalledOnce()

    media.micStatus.mockResolvedValue('granted')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByText('Listening')).toBeVisible())
  })

  it('retries a failed start without losing the selected call options', async () => {
    runtime.start.mockRejectedValueOnce({ reason: 'microphone_unavailable' })
    const { user } = await openDockSession()
    await user.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(runtime.start).toHaveBeenCalledTimes(2)
    expect(runtime.start).toHaveBeenLastCalledWith(options)
    expect(await screen.findByText('Listening')).toBeVisible()
  })

  it('surfaces an error toast when hang-up transcript persistence fails cleanly', async () => {
    runtime.end.mockResolvedValueOnce({ persistFailed: true })
    await openDockSession()

    await act(async () => {
      await realtimeVoiceStore.endCall(topicId)
    })

    expect(toastMocks.error).toHaveBeenCalledWith('Could not finish the conversation or save its transcript.')
    expect(realtimeVoiceStore.getSnapshot()).toBeUndefined()
  })
})
