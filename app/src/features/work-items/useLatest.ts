import { useState } from 'react'

/** The value, or the last non-null one it had (keeps dialog content while it animates out). */
export function useLatest<T>(value: T | null | undefined): T | null {
  const [last, setLast] = useState<T | null>(value ?? null)
  if (value != null && value !== last) setLast(value)
  return value ?? last
}
