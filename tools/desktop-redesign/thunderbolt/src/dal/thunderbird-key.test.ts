/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { afterAll, beforeEach, expect, it } from 'bun:test'
import { getDb } from '@/db/database'
import { modelsTable } from '@/db/tables'
import { migrateProviderConnections } from '@/lib/data-migrations/provider-connections'
import { bindModelProvider } from '@/providers/model-connection'
import { assertThunderbirdModel, thunderbirdConnectionId, thunderbirdModel } from '@/providers/thunderbird-model'
import { getAvailableModels, getModel, updateModel } from './models'
import { getProviderCredentials } from './provider-connections'
import { resetTestDatabase, teardownTestDatabase } from './test-utils'
import { saveThunderbirdKey } from './thunderbird-key'

beforeEach(async () => {
  await resetTestDatabase()
  await getDb().insert(modelsTable).values(thunderbirdModel)
})
afterAll(teardownTestDatabase)

it.each(['fresh', 'upgraded'] as const)(
  'keeps a %s profile usable across key updates and restarts',
  async (profile) => {
    const db = getDb()
    if (profile === 'upgraded') {
      // 0.5.1 saved directly on the model before startup moved the key to a connection.
      await updateModel(db, thunderbirdModel.id, { apiKey: 'first' })
    } else {
      await saveThunderbirdKey(db, 'first')
    }
    await migrateProviderConnections(db)
    const model = (await getModel(db, thunderbirdModel.id))!
    expect(model.providerConnectionId).toBe(thunderbirdConnectionId)
    assertThunderbirdModel(model)
    const bound = await bindModelProvider(model)
    const transport = Object.assign(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer first')
        return new Response()
      },
      { preconnect: async () => false },
    )
    await bound.wrapFetch(transport)('https://example.invalid')

    await saveThunderbirdKey(db, 'second')
    await expect(bound.assertCurrent()).rejects.toThrow()
    await migrateProviderConnections(db)
    const replaced = await bindModelProvider((await getModel(db, thunderbirdModel.id))!)
    expect(replaced.model.apiKey).toBe('second')

    await saveThunderbirdKey(db, null)
    await expect(replaced.assertCurrent()).rejects.toThrow()
    await migrateProviderConnections(db)
    expect(await getProviderCredentials(db, thunderbirdConnectionId)).toBeNull()
    expect(await getAvailableModels(db)).toContainEqual(expect.objectContaining({ id: model.id, apiKey: null }))
    await saveThunderbirdKey(db, 'reconnected')
    expect((await getModel(db, model.id))?.apiKey).toBe('reconnected')
  },
)
