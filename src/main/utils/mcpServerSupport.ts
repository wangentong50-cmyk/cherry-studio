import { macosMajorVersion } from '@main/core/platform'
import type { McpServer } from '@shared/data/types/mcpServer'
import { isBuiltinMcpServerSupported } from '@shared/utils/mcp'

/**
 * Whether the server can run on this machine. Unsupported builtin servers are treated as
 * disabled: they are never installed, resolved or connected, the UI and agent catalogs hide
 * them, and the assistant's MCP diagnostic marks them as unsupported.
 */
export const isMcpServerSupportedHere = (server: Pick<McpServer, 'installSource' | 'name'>): boolean =>
  server.installSource !== 'builtin' ||
  // Read per call: tests that mock part of @main/core/platform must not fail on import.
  isBuiltinMcpServerSupported(server.name, { platform: process.platform, macosMajorVersion })
