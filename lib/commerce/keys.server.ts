import 'server-only'
import { authenticatePartnerRequest } from '@/lib/partner-api'
import { loadAppState, saveStoreKeys } from '@/lib/server-store'

/**
 * Scopes on partner API keys. A reseller key reads the reseller catalogue;
 * a key with the `commerce` scope is Deed's own online store and may read
 * retail prices, stock per location and unit passports. Stored in app_state
 * (key id → scopes) so no table change is needed.
 */
export const KEY_SCOPES_KEY = 'deed_partnerKeyScopes'
export type KeyScope = 'commerce'
export const KNOWN_SCOPES: KeyScope[] = ['commerce']

export async function readKeyScopes(): Promise<Record<string, KeyScope[]>> {
  const v = (await loadAppState([KEY_SCOPES_KEY]).catch(() => ({})) as Record<string, unknown>)[KEY_SCOPES_KEY]
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: Record<string, KeyScope[]> = {}
  for (const [id, scopes] of Object.entries(v as Record<string, unknown>)) {
    if (Array.isArray(scopes)) out[id] = scopes.filter((s): s is KeyScope => KNOWN_SCOPES.includes(s as KeyScope))
  }
  return out
}

export async function setKeyScopes(keyId: string, scopes: KeyScope[]): Promise<void> {
  const all = await readKeyScopes()
  const clean = [...new Set(scopes.filter(s => KNOWN_SCOPES.includes(s)))]
  if (clean.length) all[keyId] = clean
  else delete all[keyId]
  await saveStoreKeys({ [KEY_SCOPES_KEY]: JSON.stringify(all) })
}

/** A partner key that also carries the commerce scope; 401 / 403 otherwise. */
export async function authenticateCommerceRequest(request: Request) {
  const auth = await authenticatePartnerRequest(request)
  if (!auth.ok) return auth
  const scopes = (await readKeyScopes())[auth.keyId] ?? []
  if (!scopes.includes('commerce')) {
    return { ok: false as const, status: 403, error: 'This API key is not allowed to read the store catalogue. Ask Deed to enable the commerce scope.' }
  }
  return auth
}
