import { describe, expect, it } from 'vitest'

import type { Assistant } from '@shared/data/types/assistant'
import {
  BuiltinMcpServerNames,
  getEffectiveMcpMode,
  isBuiltinMcpServerSupported,
  isMcpContentBlock
} from '@shared/utils/mcp'

describe('isMcpContentBlock', () => {
  it.each([
    ['text', { type: 'text', text: 'hello' }],
    ['image', { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }],
    ['audio', { type: 'audio', data: 'UklGRg==', mimeType: 'audio/wav' }],
    ['resource_link', { type: 'resource_link', uri: 'file:///a.txt', name: 'a.txt' }],
    ['embedded text resource', { type: 'resource', resource: { uri: 'file:///a.txt', text: 'hi' } }],
    ['embedded blob resource', { type: 'resource', resource: { uri: 'file:///a.png', blob: 'iVBORw0KGgo=' } }]
  ])('accepts a spec-shaped %s block', (_name, block) => {
    expect(isMcpContentBlock(block)).toBe(true)
  })

  it.each([
    ['non-object', 'plain string'],
    ['missing text', { type: 'text' }],
    [
      'Anthropic-style image (source instead of data/mimeType)',
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' }
      }
    ],
    ['resource without uri', { type: 'resource', resource: { text: 'hi' } }],
    ['unknown type', { type: 'tool_use', id: 'x' }]
  ])('rejects %s', (_name, value) => {
    expect(isMcpContentBlock(value)).toBe(false)
  })
})

describe('getEffectiveMcpMode', () => {
  it('falls back to manual for a stored assistant whose settings predate mcpMode', () => {
    const assistant = { settings: {} } as Pick<Assistant, 'settings'>
    expect(getEffectiveMcpMode(assistant)).toBe('manual')
  })
})

describe('isBuiltinMcpServerSupported', () => {
  const calendar = BuiltinMcpServerNames.appleCalendar

  it('runs Apple Calendar only on macOS 14 and later', () => {
    expect(isBuiltinMcpServerSupported(calendar, { platform: 'darwin', macosMajorVersion: 14 })).toBe(true)
    expect(isBuiltinMcpServerSupported(calendar, { platform: 'darwin', macosMajorVersion: 26 })).toBe(true)
    expect(isBuiltinMcpServerSupported(calendar, { platform: 'darwin', macosMajorVersion: 13 })).toBe(false)
    expect(isBuiltinMcpServerSupported(calendar, { platform: 'darwin' })).toBe(false)
    expect(isBuiltinMcpServerSupported(calendar, { platform: 'win32' })).toBe(false)
    expect(isBuiltinMcpServerSupported(calendar, { platform: 'linux' })).toBe(false)
  })

  it('places no requirement on other builtin servers', () => {
    expect(isBuiltinMcpServerSupported(BuiltinMcpServerNames.fetch, { platform: 'win32' })).toBe(true)
  })
})
