import { useEffect } from 'react'
import { useMatch } from 'react-router-dom'
import { useActiveServer } from '@/api/ServersProvider'
import { useRepos } from '@/api/queries'
import { local } from '@/platform/storage'

const key = (serverId: string) => `compose.lastRepo.${serverId}`

/**
 * The project (repo name) the person is in: the `/p/:repo` in the URL, else the last one
 * they opened on this server, else the first repo. Null when the server has none.
 */
export function useCurrentRepo(): string | null {
  const match = useMatch('/p/:repo/*')
  const fromUrl = match?.params.repo ?? null
  const active = useActiveServer()
  const repos = useRepos()
  const serverId = active?.serverId

  useEffect(() => {
    if (fromUrl && serverId) local.set(key(serverId), fromUrl)
  }, [fromUrl, serverId])

  if (fromUrl) return fromUrl
  const names = repos.data?.map((r) => r.name) ?? []
  const last = serverId ? local.get(key(serverId)) : null
  if (last && names.includes(last)) return last
  return names[0] ?? null
}
