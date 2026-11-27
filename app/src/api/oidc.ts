import type { TokenSet } from '@/platform/bridge'

/** What the app asks Dex for. `offline_access` gets a refresh token. */
export const OIDC_SCOPES = ['openid', 'profile', 'email', 'groups', 'offline_access']

export interface OidcConfig {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  end_session_endpoint?: string
  [k: string]: unknown
}

const discoveryCache = new Map<string, Promise<OidcConfig>>()

/** `${issuer}/.well-known/openid-configuration`, cached per issuer. */
export function discover(issuer: string, doFetch: typeof fetch = fetch): Promise<OidcConfig> {
  const key = issuer.replace(/\/+$/, '')
  let found = discoveryCache.get(key)
  if (!found) {
    found = (async () => {
      const res = await doFetch(`${key}/.well-known/openid-configuration`)
      if (!res.ok) throw new Error(`Couldn't read the sign-in configuration of ${key} (${res.status})`)
      return (await res.json()) as OidcConfig
    })()
    found.catch(() => discoveryCache.delete(key))
    discoveryCache.set(key, found)
  }
  return found
}

export function clearDiscoveryCache() {
  discoveryCache.clear()
}

export interface AuthorizeParams {
  clientId: string
  redirectUri: string
  challenge: string
  state: string
  scopes?: string[]
}

export function authorizeUrl(config: OidcConfig, p: AuthorizeParams): string {
  const url = new URL(config.authorization_endpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', p.clientId)
  url.searchParams.set('redirect_uri', p.redirectUri)
  url.searchParams.set('scope', (p.scopes ?? OIDC_SCOPES).join(' '))
  url.searchParams.set('state', p.state)
  url.searchParams.set('code_challenge', p.challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

interface TokenResponse {
  id_token?: string
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

async function tokenRequest(
  config: OidcConfig,
  form: Record<string, string>,
  doFetch: typeof fetch,
  previousRefresh?: string | null,
): Promise<TokenSet> {
  const res = await doFetch(config.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
  })
  let body: TokenResponse = {}
  try {
    body = (await res.json()) as TokenResponse
  } catch {
    /* not JSON */
  }
  if (!res.ok || !body.id_token) {
    throw new Error(body.error_description || body.error || `Sign-in failed (${res.status})`)
  }
  return toTokenSet(body.id_token, body.refresh_token ?? previousRefresh ?? null, body.expires_in)
}

export function exchangeCode(
  config: OidcConfig,
  p: { code: string; verifier: string; clientId: string; redirectUri: string },
  doFetch: typeof fetch = fetch,
): Promise<TokenSet> {
  return tokenRequest(
    config,
    {
      grant_type: 'authorization_code',
      code: p.code,
      code_verifier: p.verifier,
      client_id: p.clientId,
      redirect_uri: p.redirectUri,
    },
    doFetch,
  )
}

export function refreshTokens(
  config: OidcConfig,
  p: { refreshToken: string; clientId: string },
  doFetch: typeof fetch = fetch,
): Promise<TokenSet> {
  return tokenRequest(
    config,
    { grant_type: 'refresh_token', refresh_token: p.refreshToken, client_id: p.clientId },
    doFetch,
    p.refreshToken,
  )
}

export interface IdClaims {
  sub?: string
  exp?: number
  iat?: number
  email?: string
  name?: string
  groups?: string[]
  [k: string]: unknown
}

/** Read a JWT's claims. No signature check: the server verifies every token it gets. */
export function parseJwt(token: string): IdClaims | null {
  const part = token.split('.')[1]
  if (!part) return null
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')
    const json = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
    return JSON.parse(json) as IdClaims
  } catch {
    return null
  }
}

/** Tokens with expiresAt from the id token's `exp`, else from expires_in, else one hour. */
export function toTokenSet(idToken: string, refreshToken: string | null, expiresIn?: number): TokenSet {
  const exp = parseJwt(idToken)?.exp
  const expiresAt = exp ? exp * 1000 : Date.now() + (expiresIn ?? 3600) * 1000
  return { idToken, refreshToken, expiresAt }
}
