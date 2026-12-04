export interface NotificationRequest {
  title: string
  body: string
}

export function notificationRequestFromArgs(args: readonly string[]): NotificationRequest | null {
  const marker = args.indexOf('--compose-notify')
  const body = marker < 0 ? undefined : args[marker + 1]
  return body ? { title: 'Compose Build', body } : null
}
