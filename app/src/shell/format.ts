const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** `$7.21`. */
export function formatUsd(value: number | null | undefined): string {
  return usd.format(value ?? 0)
}

/** `/p/billing-engine-v2` plus an optional sub path. */
export function projectPath(repo: string, sub = ''): string {
  return `/p/${encodeURIComponent(repo)}${sub ? `/${sub.replace(/^\/+/, '')}` : ''}`
}
