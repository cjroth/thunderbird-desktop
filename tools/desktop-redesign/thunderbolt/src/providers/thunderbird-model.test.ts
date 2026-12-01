/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { expect, it } from 'bun:test'
import type { Model } from '@/types'
import {
  assertThunderbirdConnection,
  assertThunderbirdModel,
  thunderbirdConnectionId,
  thunderbirdModel,
} from './thunderbird-model'

const ready: Model = { ...thunderbirdModel, apiKey: 'test-only', reasoningEffort: null }

it('binds the direct Tinfoil row, with or without a saved key', () => {
  expect(() => assertThunderbirdModel(ready)).not.toThrow()
  expect(() => assertThunderbirdModel({ ...ready, apiKey: null })).not.toThrow()
})

it.each([
  { id: 'old-selection' },
  { model: 'deepseek-v4-flash' },
  { provider: 'openai' as const },
  { isConfidential: 0 },
  { isSystem: 1 },
  { url: 'https://example.invalid' },
  { providerConnectionId: 'other-connection' },
  { oauthProvider: 'tinfoil' as const },
])('rejects an edited provider row before binding a request (%j)', (edit) => {
  expect(() => assertThunderbirdModel({ ...ready, ...edit })).toThrow('DeepSeek V4.1 Flash')
})

const connection = { id: thunderbirdConnectionId, provider: 'tinfoil', authMethod: 'api_key', url: null } as const

it('accepts the connection assigned by the provider migration', () => {
  expect(() => assertThunderbirdModel({ ...ready, providerConnectionId: thunderbirdConnectionId })).not.toThrow()
  expect(() => assertThunderbirdConnection(connection)).not.toThrow()
})

it.each([
  { id: 'unrelated' },
  { provider: 'openai' as const },
  { authMethod: 'oauth' as const },
  { url: 'https://example.invalid' },
])('rejects changed connection metadata before resolving credentials (%j)', (edit) => {
  expect(() => assertThunderbirdConnection({ ...connection, ...edit })).toThrow('DeepSeek V4.1 Flash')
})
