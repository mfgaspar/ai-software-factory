import { useMatch } from 'react-router-dom'

/** The project in the URL (`/p/:repo/...`), or null on server-wide screens like the project list. */
export function useRepoInUrl(): string | null {
  return useMatch('/p/:repo/*')?.params.repo ?? null
}
