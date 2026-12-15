import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ComposerContextValue } from '@renderer/components/composer/ComposerContext'
import type * as VoiceModule from '@renderer/services/voice'
import type { AgentSessionFollowup } from '@shared/ai/agentSessionFollowups'
import type { AgentSessionEntity } from '@shared/data/api/schemas/agentSessions'

import AgentComposerSlot from '../AgentComposerSlot'

const agentComposerPropsMock = vi.hoisted(() => ({
  last: undefined as any
}))
const rightPanelPresentationMock = vi.hoisted(() => ({ maximized: false }))
const previewInputFileInRightPaneMock = vi.hoisted(() => vi.fn())

vi.mock('@renderer/components/chat/panes/Shell', () => ({
  useRightPanelPresentationMaximized: () => rightPanelPresentationMock.maximized
}))

const voice = vi.hoisted(() => ({ active: false }))
vi.unmock('@cherrystudio/ui')
vi.mock('@renderer/services/voice', async (importOriginal) => {
  const real = await importOriginal<typeof VoiceModule>()
  const call = {
    id: 'call',
    startedAt: Date.now(),
    options: {},
    controller: new real.RealtimeVoiceController()
  }
  return { ...real, useActiveRealtimeVoice: () => (voice.active ? call : undefined) }
})

vi.mock('@renderer/components/composer/variants/AgentComposer', () => ({
  default: (props: any) => {
    agentComposerPropsMock.last = props
    return <div data-testid="agent-composer" />
  },
  MissingAgentHomeComposer: ({
    onAgentChange,
    agentChanging
  }: {
    onAgentChange?: (agentId: string | null) => void | Promise<void>
    agentChanging?: boolean
  }) => (
    <button type="button" disabled={agentChanging} onClick={() => void onAgentChange?.('agent-2')}>
      Select active agent
    </button>
  )
}))

vi.mock('../components/AgentRightPane', () => ({
  useOptionalAgentRightPaneActions: () => ({
    canPreviewInputFileInRightPane: true,
    previewInputFileInRightPane: previewInputFileInRightPaneMock
  })
}))

const session = { id: 'session-1', agentId: 'agent-1' } as AgentSessionEntity

const baseProps = {
  agentId: 'agent-1',
  isMultiSelectMode: false,
  session,
  sessionId: session.id,
  sendMessage: vi.fn(),
  stop: vi.fn(),
  isStreaming: false,
  sendDisabled: true,
  cancelEditing: vi.fn(),
  resendEditedMessage: vi.fn(),
  composerContext: {}
}

describe('AgentComposerSlot', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en-US')
  })

  beforeEach(() => {
    voice.active = false
    agentComposerPropsMock.last = undefined
    rightPanelPresentationMock.maximized = false
  })

  it('keeps the same call controls mounted while a permission or question takes focus', () => {
    voice.active = true
    const { rerender } = render(<AgentComposerSlot {...baseProps} />)
    const hangUp = screen.getByRole('button', { name: 'End conversation' })
    for (const id of ['permission', 'question']) {
      const composerContext: ComposerContextValue = {
        overrides: [{ id, priority: 100, render: () => <button type="button">{id}</button> }]
      }
      rerender(<AgentComposerSlot {...baseProps} composerContext={composerContext} />)
      expect(screen.getByRole('button', { name: id })).toBeVisible()
      expect(screen.getByRole('button', { name: 'End conversation' })).toBe(hangUp)
    }
  })

  it('can stop an existing session run from the call before any voice work event arrives', async () => {
    voice.active = true
    const user = userEvent.setup()
    const stop = vi.fn(async () => {})
    render(<AgentComposerSlot {...baseProps} isStreaming stop={stop} />)
    await user.click(screen.getByRole('button', { name: 'Stop the active run and cancel queued tasks' }))
    expect(stop).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'End conversation' })).toBeVisible()
  })

  it('lets an unlinked session select an active agent', async () => {
    const user = userEvent.setup()
    const onAgentChange = vi.fn()
    render(<AgentComposerSlot {...baseProps} agentId={undefined} onAgentChange={onAgentChange} />)

    await user.click(screen.getByRole('button', { name: 'Select active agent' }))

    expect(onAgentChange).toHaveBeenCalledWith('agent-2')
  })

  it('keeps a queued draft open when its revision is stale and cancels back to the original composer', async () => {
    vi.mocked(window.api.ipcApi.request)
      .mockResolvedValueOnce({ ok: true, data: false })
      .mockResolvedValueOnce({ ok: true, data: true })
      .mockResolvedValueOnce({ ok: true, data: false })
      .mockResolvedValueOnce({ ok: true, data: true })
    const original = { initialDraft: { text: 'Original composer draft', tokens: [] } }
    const topicId = 'agent-session:session-1'
    const item: AgentSessionFollowup = {
      id: 'queued-1',
      revision: 1,
      parts: [{ type: 'text', text: 'Original queued input' }]
    }
    const parts = [{ type: 'text', text: 'Attempted edit' }]
    render(<AgentComposerSlot {...baseProps} isStreaming sendDisabled={false} composerLaunchOptions={original} />)

    await act(async () => {
      await agentComposerPropsMock.last.onEditQueuedFollowup(topicId, item)
    })
    expect(agentComposerPropsMock.last.launchOptions).toEqual(original)
    await act(async () => {
      await agentComposerPropsMock.last.onEditQueuedFollowup(topicId, item)
    })
    expect(agentComposerPropsMock.last.sendDisabled).toBe(false)
    await act(async () => {
      await agentComposerPropsMock.last.sendMessage(undefined, { body: { userMessageParts: parts } })
    })

    expect(agentComposerPropsMock.last.launchOptions.editing.messageId).toBe(item.id)
    await act(async () => {
      await agentComposerPropsMock.last.launchOptions.editing.onCancel()
    })
    expect(agentComposerPropsMock.last.launchOptions).toEqual(original)
  })
})
