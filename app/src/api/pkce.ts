/** PKCE (RFC 7636) and state helpers on WebCrypto. */

export function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let bin = ''
  for (const b of arr) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A random URL-safe string from `bytes` random bytes (32 → 43 characters). */
export function randomString(bytes = 32): string {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return base64url(buf)
}

export function createVerifier(): string {
  return randomString(32)
}

/** S256 challenge: base64url(SHA-256(verifier)). */
export async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64url(digest)
}

export function createState(): string {
  return randomString(16)
}

export interface Pkce {
  verifier: string
  challenge: string
  state: string
}

export async function createPkce(): Promise<Pkce> {
  const verifier = createVerifier()
  return { verifier, challenge: await challengeFor(verifier), state: createState() }
}
