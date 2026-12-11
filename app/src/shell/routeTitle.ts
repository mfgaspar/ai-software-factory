import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

const APP = 'Compose Build'

/** A readable page name for a pathname, so tabs, history and screen readers can tell routes apart. */
export function routeTitle(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (parts.length === 0) return 'Projects'
  const [head, repo, section, key, tail] = parts
  if (head === 'p' && repo) {
    if (!section) return repo
    const names: Record<string, string> = {
      foundation: 'Intention & Foundation',
      setup: 'Project setup',
      new: 'New work item',
      settings: 'Project settings',
      workflows: 'Workflows',
    }
    if (section === 'items' && key) return `${key}${tail === 'edit' ? ' (edit)' : ''} · ${repo}`
    return `${names[section] ?? section} · ${repo}`
  }
  const top: Record<string, string> = {
    audit: 'Audit',
    documentation: 'Documentation',
    settings: 'Server settings',
    workflows: 'Workflows',
    'new-project': 'New project',
    connect: 'Connect',
  }
  return top[head] ?? 'Not found'
}

/**
 * Keeps `document.title` in step with the route and, after a navigation (not the first load),
 * moves focus to the main region so screen-reader and keyboard users land on the new content.
 */
export function useRouteAnnouncer(mainId = 'main') {
  const { pathname } = useLocation()
  const first = useRef(true)
  useEffect(() => {
    document.title = `${routeTitle(pathname)} · ${APP}`
    if (first.current) {
      first.current = false
      return
    }
    document.getElementById(mainId)?.focus({ preventScroll: true })
  }, [pathname, mainId])
}
