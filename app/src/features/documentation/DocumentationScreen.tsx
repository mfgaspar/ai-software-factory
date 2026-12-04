import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { Page } from '@/shell/Page'
import { useIsMobile } from '@/shell/useIsMobile'
import { Eyebrow, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/ui'
import { DEFAULT_DOCUMENTATION_TOPIC, DOC_TOPICS } from './content'

export function DocumentationScreen() {
  const [params, setParams] = useSearchParams()
  const { pathname } = useLocation()
  const mobile = useIsMobile()
  const requested = params.get('section')
  const active =
    DOC_TOPICS.find((topic) => topic.id === requested) ??
    DOC_TOPICS.find((topic) => topic.id === DEFAULT_DOCUMENTATION_TOPIC)!
  const categories = [...new Set(DOC_TOPICS.map((topic) => topic.category))]

  const topicHref = (id: string) => {
    const next = new URLSearchParams(params)
    if (id === DEFAULT_DOCUMENTATION_TOPIC) next.delete('section')
    else next.set('section', id)
    const search = next.toString()
    return `${pathname}${search ? `?${search}` : ''}`
  }
  const selectTopic = (id: string) => {
    const next = new URLSearchParams(params)
    if (id === DEFAULT_DOCUMENTATION_TOPIC) next.delete('section')
    else next.set('section', id)
    setParams(next)
  }

  return (
    <Page fill className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <Eyebrow>Compose Build handbook</Eyebrow>
          <h1 className="text-heading font-semibold">Documentation</h1>
          <p className="text-sm text-muted">Guides for projects, work, runs, and administration.</p>
        </div>
        {mobile && (
          <Select value={active.id} onValueChange={selectTopic}>
            <SelectTrigger aria-label="Documentation topic" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DOC_TOPICS.map((topic) => (
                <SelectItem key={topic.id} value={topic.id}>
                  {topic.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </header>

      <div className="grid min-h-0 gap-4 md:grid-cols-[220px_minmax(0,1fr)] desk:flex-1 desk:grid-cols-[230px_minmax(0,1fr)]">
        {!mobile && (
          <nav
            aria-label="Documentation topics"
            className="min-w-0 rounded-sm border border-line bg-card p-3 desk:overflow-y-auto"
          >
            {categories.map((category) => (
              <div key={category} className="mb-4 last:mb-0">
                <h2 className="mb-2 px-2 font-mono text-caption font-semibold tracking-wider text-muted uppercase">
                  {category}
                </h2>
                <ul className="flex flex-col gap-1">
                  {DOC_TOPICS.filter((topic) => topic.category === category).map((topic) => (
                    <li key={topic.id}>
                      <Link
                        to={topicHref(topic.id)}
                        aria-current={active.id === topic.id ? 'page' : undefined}
                        className={`block rounded-control px-2 py-2 transition-tone hover:bg-paper-2 ${
                          active.id === topic.id
                            ? 'bg-paper-2 font-semibold text-ink'
                            : 'text-muted'
                        }`}
                      >
                        <span className="block text-sm">{topic.title}</span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-muted">{topic.summary}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        )}

        <article
          aria-labelledby="documentation-article-title"
          className="min-w-0 rounded-sm border border-line bg-card p-5 md:p-7 desk:overflow-y-auto"
        >
          <header className="mb-6 flex flex-col gap-2 border-b border-line pb-5">
            <p className="font-mono text-caption font-semibold tracking-wider text-muted uppercase">
              {active.category}
            </p>
            <h2 id="documentation-article-title" className="text-heading font-semibold">
              {active.title}
            </h2>
            <p className="max-w-3xl text-sm text-muted">{active.summary}</p>
          </header>
          <div className="flex max-w-3xl flex-col gap-7">{active.content}</div>
          <footer className="mt-8 border-t border-line pt-4">
            <Link to="/" className="font-mono text-xs font-semibold text-muted underline underline-offset-2 hover:text-ink">
              Back to projects
            </Link>
          </footer>
        </article>
      </div>
    </Page>
  )
}

export default DocumentationScreen
