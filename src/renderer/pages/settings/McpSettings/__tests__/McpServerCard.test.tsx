import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type * as McpServerHooks from '@renderer/hooks/useMcpServer'
import { popup } from '@renderer/services/popup'
import { toast } from '@renderer/services/toast'
import type { McpServer } from '@shared/data/types/mcpServer'

import McpServerCard from '../McpServerCard'

const mocks = vi.hoisted(() => ({
  invalidate: vi.fn(),
  request: vi.fn(),
  update: vi.fn()
}))

vi.mock('@renderer/hooks/useMcpServer', async (importOriginal) => {
  const actual = await importOriginal<typeof McpServerHooks>()
  return {
    ...actual,
    useMcpServerMutations: (id: string) => {
      const mutations = actual.useMcpServerMutations(id)
      return {
        ...mutations,
        updateMcpServer: (...args: Parameters<typeof mutations.updateMcpServer>) => {
          mocks.update(...args)
          return mutations.updateMcpServer(...args)
        }
      }
    }
  }
})

vi.mock('@renderer/ipc', () => ({
  ipcApi: { request: mocks.request }
}))

vi.mock('@renderer/data/hooks/useDataApi', async (importOriginal) => {
  const actual = await importOriginal<object>()
  return { ...actual, useInvalidateCache: () => mocks.invalidate }
})

vi.mock('@renderer/hooks/useMcpRuntimeStatus', () => ({
  useMcpRuntimeStatus: () => ({ state: 'disabled', lastError: undefined })
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<object>()
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key })
  }
})

describe('McpServerCard', () => {
  it('reads an active server version without asking the runtime to connect', async () => {
    mocks.request.mockReset().mockResolvedValue('1.2.3')
    const server: McpServer = { id: 'oauth-server', name: 'OAuth', type: 'streamableHttp', isActive: true }

    render(<McpServerCard server={server} onEdit={vi.fn()} />)

    expect(await screen.findByText('1.2.3')).toBeInTheDocument()
    expect(mocks.request).toHaveBeenCalledWith('mcp.server.get_version', { serverId: 'oauth-server', connect: false })
  })

  it('does not expose a sidebar shortcut action', () => {
    const server: McpServer = {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Filesystem',
      type: 'stdio',
      command: 'npx',
      isActive: false
    }

    render(<McpServerCard server={server} onEdit={vi.fn()} />)

    expect(screen.queryByRole('button', { name: 'launchpad.pin_to_sidebar' })).not.toBeInTheDocument()
  })

  it('deletes a server whose card crashed through the mcp.server.remove IPC channel', async () => {
    mocks.request.mockResolvedValue(undefined)
    mocks.invalidate.mockResolvedValue(undefined)
    // Silence React's console noise for the deliberately crashed card body.
    vi.spyOn(console, 'error').mockImplementation(() => {})

    // A corrupt row (non-string name) crashes the card body; the error fallback
    // is the card's only delete entry point for such a broken server.
    const brokenServer: McpServer = {
      id: 'server-1',
      name: { corrupt: true } as unknown as string,
      type: 'stdio',
      command: 'broken',
      isActive: false
    }

    const user = userEvent.setup()
    render(<McpServerCard server={brokenServer} onEdit={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: /common\.delete/ }))

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(popup.confirm).toHaveBeenCalled()
    expect(mocks.request).toHaveBeenCalledWith('mcp.server.remove', { serverId: 'server-1' })
    expect(mocks.invalidate).toHaveBeenCalledWith('/mcp-servers')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('asks for calendar access before enabling Apple Calendar while access is undetermined', async () => {
    mocks.request.mockReset().mockImplementation(async (route: string) => {
      if (route === 'system.mac.calendar_access_status') return 'not-determined'
      if (route === 'system.mac.request_calendar_access') return 'denied'
      return null
    })
    const server: McpServer = {
      id: 'apple-calendar-id',
      name: '@cherry/apple-calendar',
      type: 'stdio',
      command: 'cherry-apple-calendar',
      installSource: 'builtin',
      isActive: false
    }
    const user = userEvent.setup()
    render(<McpServerCard server={server} onEdit={vi.fn()} />)

    await user.click(screen.getByRole('switch'))

    // The server is enabled whatever the answer, and only after the prompt is answered.
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ body: { isActive: true } }))
    const requestIndex = mocks.request.mock.calls.findIndex(([route]) => route === 'system.mac.request_calendar_access')
    expect(requestIndex).toBeGreaterThanOrEqual(0)
    expect(mocks.request.mock.invocationCallOrder[requestIndex]).toBeLessThan(mocks.update.mock.invocationCallOrder[0])
  })
})
