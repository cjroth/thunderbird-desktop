/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import type { AnyDrizzleDatabase } from '@/db/database-interface'
import { writeProviderCredentials } from '@/providers/credentials'
import { assertThunderbirdModel, thunderbirdConnectionId, thunderbirdModel } from '@/providers/thunderbird-model'
import { getModel, updateModelInTransaction } from './models'
import { saveProviderConnectionInTransaction } from './provider-connections'

/** Use the same connection for first-time setup and profiles upgraded by the provider migration. */
export const saveThunderbirdKey = (db: AnyDrizzleDatabase, apiKey: string | null): Promise<void> =>
  db.transaction(async (tx) => {
    const model = await getModel(tx, thunderbirdModel.id)
    if (!model) {
      throw new Error('Thunderbird model is missing')
    }
    assertThunderbirdModel(model)

    if (apiKey !== null) {
      await saveProviderConnectionInTransaction(tx, {
        id: thunderbirdConnectionId,
        provider: 'tinfoil',
        name: 'Tinfoil',
        authMethod: 'api_key',
        credentials: { apiKey },
      })
    } else if (model.providerConnectionId) {
      await writeProviderCredentials(tx, thunderbirdConnectionId, null, null)
    }

    // A keyless, unlinked model remains available to the setup UI. Never leave a
    // legacy secret for the next startup migration to restore after a clear.
    await updateModelInTransaction(tx, model.id, {
      providerConnectionId: apiKey === null ? null : thunderbirdConnectionId,
      apiKey: null,
    })
  })
