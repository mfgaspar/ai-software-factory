/*
 * What the desktop app keeps on disk, in Electron's userData folder:
 *   servers.json       the server list (no secrets)
 *   tokens.json        { [serverId]: base64(safeStorage ciphertext of the TokenSet JSON) }
 *   window-state.json  the window's last bounds
 * When the OS can't encrypt (safeStorage unavailable, e.g. Linux without a keyring), sign-ins
 * stay in memory only: never written in clear text.
 *
 * Electron's safeStorage is passed in, so this module has no Electron imports.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ServerConn, TokenSet } from '../src/platform/bridge'

export interface Cipher {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch {
    return null
  }
}

/** Write via a temp file + rename so a crash never leaves half a file. */
async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 })
  await fs.rename(tmp, file)
}

export class DesktopStore {
  private readonly serversFile: string
  private readonly tokensFile: string
  private readonly memoryTokens = new Map<string, TokenSet>()
  private warned = false
  /** Serialise writes to tokens.json (read-modify-write). */
  private tokenQueue: Promise<unknown> = Promise.resolve()

  constructor(
    dir: string,
    private readonly cipher: Cipher,
    private readonly warn: (msg: string) => void = console.warn,
  ) {
    this.serversFile = path.join(dir, 'servers.json')
    this.tokensFile = path.join(dir, 'tokens.json')
  }

  async getServers(): Promise<ServerConn[]> {
    const list = await readJson<ServerConn[]>(this.serversFile)
    return Array.isArray(list) ? list : []
  }

  async setServers(list: ServerConn[]): Promise<void> {
    await writeJson(this.serversFile, list)
  }

  private encrypted(): boolean {
    const ok = this.cipher.isEncryptionAvailable()
    if (!ok && !this.warned) {
      this.warned = true
      this.warn('safeStorage encryption is unavailable: sign-ins are kept in memory only and end when the app quits.')
    }
    return ok
  }

  async getTokens(serverId: string): Promise<TokenSet | null> {
    if (!this.encrypted()) return this.memoryTokens.get(serverId) ?? null
    const all = (await readJson<Record<string, string>>(this.tokensFile)) ?? {}
    const blob = all[serverId]
    if (typeof blob !== 'string') return null
    try {
      return JSON.parse(this.cipher.decryptString(Buffer.from(blob, 'base64'))) as TokenSet
    } catch {
      return null
    }
  }

  setTokens(serverId: string, tokens: TokenSet): Promise<void> {
    if (!this.encrypted()) {
      this.memoryTokens.set(serverId, tokens)
      return Promise.resolve()
    }
    return this.updateTokens((all) => {
      all[serverId] = this.cipher.encryptString(JSON.stringify(tokens)).toString('base64')
    })
  }

  clearTokens(serverId: string): Promise<void> {
    this.memoryTokens.delete(serverId)
    if (!this.cipher.isEncryptionAvailable()) return Promise.resolve()
    return this.updateTokens((all) => {
      delete all[serverId]
    })
  }

  private updateTokens(change: (all: Record<string, string>) => void): Promise<void> {
    const next = this.tokenQueue.then(async () => {
      const all = (await readJson<Record<string, string>>(this.tokensFile)) ?? {}
      change(all)
      await writeJson(this.tokensFile, all)
    })
    this.tokenQueue = next.catch(() => {})
    return next
  }
}

export interface WindowBounds {
  x?: number
  y?: number
  width: number
  height: number
  maximized?: boolean
}

export async function loadWindowBounds(dir: string): Promise<WindowBounds | null> {
  const b = await readJson<WindowBounds>(path.join(dir, 'window-state.json'))
  if (!b || typeof b.width !== 'number' || typeof b.height !== 'number') return null
  return b
}

export function saveWindowBounds(dir: string, bounds: WindowBounds): Promise<void> {
  return writeJson(path.join(dir, 'window-state.json'), bounds)
}
