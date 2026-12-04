/*
 * Checks for every value that crosses the IPC boundary. The renderer is ours, but main never
 * trusts its arguments: a bad value throws and the invoke rejects. Pure (no Electron).
 */
import type {
  DesktopRefreshOptions,
  DesktopNotification,
  DesktopSignInOptions,
  ServerConn,
  TokenSet,
} from '../src/platform/bridge'

export class InvalidArgument extends Error {
  constructor(what: string) {
    super(`Invalid argument: ${what}`)
    this.name = 'InvalidArgument'
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown, max = 4096): v is string => typeof v === 'string' && v.length <= max
const isNonEmpty = (v: unknown, max = 4096): v is string => isStr(v, max) && v.length > 0
const isNullableStr = (v: unknown): v is string | null => v === null || isStr(v)

function httpUrl(v: unknown): URL | null {
  if (!isNonEmpty(v, 8192)) return null
  try {
    const url = new URL(v)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

export function serverId(v: unknown): string {
  if (!isNonEmpty(v, 200)) throw new InvalidArgument('server id')
  return v
}

export function serverConn(v: unknown): ServerConn {
  if (!isObj(v)) throw new InvalidArgument('server')
  const { id, url, name, version, auth } = v
  if (!isNonEmpty(id, 200) || !httpUrl(url) || !isStr(name, 500) || !isStr(version, 200)) {
    throw new InvalidArgument('server')
  }
  if (!isObj(auth) || typeof auth.enabled !== 'boolean' || !isNullableStr(auth.issuer) || !isNullableStr(auth.client_id)) {
    throw new InvalidArgument('server auth')
  }
  return {
    id,
    url: url as string,
    name,
    version,
    auth: { enabled: auth.enabled, issuer: auth.issuer, client_id: auth.client_id },
  }
}

export function serverList(v: unknown): ServerConn[] {
  if (!Array.isArray(v) || v.length > 200) throw new InvalidArgument('server list')
  return v.map(serverConn)
}

export function tokenSet(v: unknown): TokenSet {
  if (!isObj(v)) throw new InvalidArgument('tokens')
  const { idToken, refreshToken, expiresAt } = v
  if (!isNonEmpty(idToken, 65536)) throw new InvalidArgument('id token')
  if (refreshToken !== undefined && refreshToken !== null && !isStr(refreshToken, 65536)) {
    throw new InvalidArgument('refresh token')
  }
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) throw new InvalidArgument('expiresAt')
  return { idToken, refreshToken: (refreshToken as string | null | undefined) ?? null, expiresAt }
}

export function signInOptions(v: unknown): DesktopSignInOptions {
  if (!isObj(v)) throw new InvalidArgument('sign-in options')
  const { issuer, clientId, scopes } = v
  if (!httpUrl(issuer)) throw new InvalidArgument('issuer')
  if (!isNonEmpty(clientId, 500)) throw new InvalidArgument('client id')
  if (!Array.isArray(scopes) || scopes.length > 50 || !scopes.every((s) => isNonEmpty(s, 200) && !/\s/.test(s))) {
    throw new InvalidArgument('scopes')
  }
  return { issuer: issuer as string, clientId, scopes: [...scopes] }
}

export function refreshOptions(v: unknown): DesktopRefreshOptions {
  if (!isObj(v)) throw new InvalidArgument('refresh options')
  const { issuer, clientId, refreshToken } = v
  if (!httpUrl(issuer)) throw new InvalidArgument('issuer')
  if (!isNonEmpty(clientId, 500)) throw new InvalidArgument('client id')
  if (!isNonEmpty(refreshToken, 65536)) throw new InvalidArgument('refresh token')
  return { issuer: issuer as string, clientId, refreshToken }
}

export function notification(v: unknown): DesktopNotification {
  if (!isObj(v)) throw new InvalidArgument('notification')
  const { title, body } = v
  if (!isNonEmpty(title, 500)) throw new InvalidArgument('notification title')
  if (!isNonEmpty(body, 2000)) throw new InvalidArgument('notification body')
  if (!title.trim() || !body.trim()) throw new InvalidArgument('notification text')
  return { title, body }
}

/** Only http(s) links leave the app (no file:, javascript:, custom schemes). */
export function externalUrl(v: unknown): string {
  const url = httpUrl(v)
  if (!url) throw new InvalidArgument('url (http or https only)')
  return url.toString()
}

export function isExternalHttp(v: string): boolean {
  return httpUrl(v) !== null
}
