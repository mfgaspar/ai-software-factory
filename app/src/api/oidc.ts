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

/** Marks a refusal in the message, so it survives Electron's IPC (which keeps only messages). */
export const REFUSED_TAG = '[token_refused]'

/**
 * The token endpoint answered with an error. `refused`: it turned the grant down for good
 * (OIDC `invalid_grant` or `invalid_client`, or HTTP 400 / 401): sign in again. Anything else
 * (5xx, a non-JSON answer) may pass.
 */
export class OidcTokenError extends Error {
  readonly refused: boolean
  constructor(
    readonly status: number,
    readonly code: string | null,
    description: string,
  ) {
    const refused = code === 'invalid_grant' || code === 'invalid_client' || status === 400 || status === 401
    super(description)
    this.name = 'OidcTokenError'
    this.refused = refused
  }
}

/**
 * Whether a refresh failed because the token endpoint refused the refresh token (sign out),
 * not because Dex was unreachable or failing (keep the sign-in, try again). Works for
 * errors that crossed IPC too (by the tag in the message).
 */
export function isRefusedGrant(err: unknown): boolean {
  if (err instanceof OidcTokenError) return err.refused
  return err instanceof Error && err.message.includes(REFUSED_TAG)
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
    throw new OidcTokenError(
      res.status,
      body.error ?? null,
      body.error_description || body.error || `Sign-in failed (${res.status})`,
    )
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

/** Renew with a refresh token. A refusal's message carries REFUSED_TAG (see isRefusedGrant). */
export async function refreshTokens(
  config: OidcConfig,
  p: { refreshToken: string; clientId: string },
  doFetch: typeof fetch = fetch,
): Promise<TokenSet> {
  try {
    return await tokenRequest(
      config,
      { grant_type: 'refresh_token', refresh_token: p.refreshToken, client_id: p.clientId },
      doFetch,
      p.refreshToken,
    )
  } catch (err) {
    if (err instanceof OidcTokenError && err.refused) err.message = `${err.message} ${REFUSED_TAG}`
    throw err
  }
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
