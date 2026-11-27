import { useParams } from 'react-router-dom'
import { Panel } from '@/ui'
import { Page } from './Page'

/** Stand-in for a screen a later task builds. */
export function ScreenPlaceholder({ name }: { name: string }) {
  const params = useParams()
  const shown = Object.entries(params).filter(([, v]) => v)
  return (
    <Page>
      <Panel title={name}>
        <h1 className="text-heading font-semibold">{name}</h1>
        {shown.length > 0 && (
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-xs">
            {shown.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </Panel>
    </Page>
  )
}
