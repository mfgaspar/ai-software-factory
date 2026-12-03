import { ChevronRightIcon } from '@radix-ui/react-icons'
import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { useDateRange } from './dateRange'
import { projectPath } from './format'

export interface Crumb {
  label: string
  /** Omit for the current page (the last crumb). */
  to?: string
}

/**
 * `Projects / billing-engine-v2 / CB-6`: always starts at the project list, then the project
 * when `repo` is given, then `trail`. The last crumb is the current page.
 */
export function Breadcrumb({ repo, trail = [] }: { repo?: string; trail?: Crumb[] }) {
  const range = useDateRange()
  const crumbs: Crumb[] = [
    { label: 'Projects', to: `/${range.search}` },
    ...(repo ? [{ label: repo, to: trail.length ? projectPath(repo) + range.search : undefined }] : []),
    ...trail,
  ]
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-xs text-muted">
        {crumbs.map((c, i) => (
          <Fragment key={`${i}-${c.label}`}>
            {i > 0 && (
              <li aria-hidden>
                <ChevronRightIcon />
              </li>
            )}
            <li className="min-w-0 truncate" aria-current={c.to ? undefined : 'page'}>
              {c.to ? (
                <Link to={c.to} className="hover:text-ink hover:underline">
                  {c.label}
                </Link>
              ) : (
                <span className="text-ink">{c.label}</span>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  )
}
