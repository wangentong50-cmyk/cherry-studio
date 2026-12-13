import { MockUseCacheUtils } from '@test-mocks/renderer/useCache'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { useBuiltinMcpCatalog } from '@renderer/hooks/useBuiltinMcpCatalog'
import type { McpProviderKey } from '@renderer/utils/mcpDiscovery'
import { PRESET_MCP_SERVERS } from '@shared/data/presets/mcpServers'
import { BuiltinMcpServerNames } from '@shared/utils/mcp'

import { MarketplaceMcp } from '../MarketplaceMcp'

vi.mock('@cherrystudio/ui', async (importOriginal) => importOriginal())
vi.mock('@renderer/hooks/useMcpServer', () => ({ useMcpServers: () => ({ addMcpServer: vi.fn() }) }))
const mocks = vi.hoisted(() => ({ openSettingsTab: vi.fn() }))
vi.mock('@renderer/services/mainWindowNavigation', () => ({ openSettingsTab: mocks.openSettingsTab }))
vi.mock('@renderer/services/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function Catalog({
  presets = [],
  moreSources = true,
  add = vi.fn()
}: {
  presets?: ReturnType<typeof useBuiltinMcpCatalog>['presets']
  moreSources?: boolean
  add?: ReturnType<typeof useBuiltinMcpCatalog>['add']
}) {
  const [providerKey, setProviderKey] = useState<McpProviderKey>()
  const catalog: ReturnType<typeof useBuiltinMcpCatalog> = {
    presets,
    featured: [],
    mcpServers: [],
    findInstalled: () => undefined,
    add,
    installFeatured: vi.fn(),
    adding: new Set(),
    isLoading: false,
    error: undefined,
    retry: vi.fn()
  }
  return (
    <MarketplaceMcp
      catalog={catalog}
      query=""
      moreSources={moreSources}
      active
      providerKey={providerKey}
      onProviderChange={setProviderKey}
    />
  )
}

beforeEach(async () => {
  await i18next.changeLanguage('en-us')
  MockUseCacheUtils.resetMocks()
  localStorage.clear()
})
afterEach(cleanup)

it('configures a provider inside Marketplace and retains its saved API key when reopened', async () => {
  const user = userEvent.setup()
  localStorage.setItem('modelscope_token', 'saved-token')
  render(<Catalog />)
  const configure = screen.getByRole('button', { name: 'Configure: ModelScope' })
  await user.click(configure)
  expect(screen.getByRole('dialog', { name: 'ModelScope' })).toBeVisible()
  const token = await screen.findByDisplayValue('saved-token')
  await user.clear(token)
  await user.type(token, 'replacement-token')
  expect(localStorage.getItem('modelscope_token')).toBe('replacement-token')
  await user.click(screen.getByRole('button', { name: /^Close$/ }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(configure).toHaveFocus()
  await user.click(configure)
  expect(await screen.findByDisplayValue('replacement-token')).toBeVisible()
})

it('explains filesystem configuration before the server is installed', async () => {
  const user = userEvent.setup()
  const filesystem = PRESET_MCP_SERVERS.find((preset) => preset.name === BuiltinMcpServerNames.filesystem)!
  render(<Catalog presets={[filesystem]} moreSources={false} />)

  await user.click(screen.getByText(BuiltinMcpServerNames.filesystem, { exact: true }))

  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByRole('heading', { name: 'Configuration guide' })).toBeVisible()
  expect(dialog.getByText(/first line of Arguments/)).toHaveTextContent('built-in MCP workspace')
  expect(dialog.getByText('WORKSPACE_ROOT=/absolute/path/to/workspace', { exact: true })).toBeVisible()
})

// Calendar access is granted on the server's settings page, so adding Apple Calendar goes there.
it('opens the Apple Calendar settings page after adding it', async () => {
  const user = userEvent.setup()
  const preset = PRESET_MCP_SERVERS.find((server) => server.name === BuiltinMcpServerNames.appleCalendar)!
  const add = vi.fn(async () => ({ ...preset, id: 'apple-calendar-id' }))
  render(<Catalog presets={[preset]} moreSources={false} add={add} />)

  await user.click(screen.getByRole('button', { name: `Add: ${BuiltinMcpServerNames.appleCalendar}` }))

  await waitFor(() => expect(mocks.openSettingsTab).toHaveBeenCalledWith('/settings/mcp/settings/apple-calendar-id'))
})
