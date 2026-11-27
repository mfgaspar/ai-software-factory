/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Web build: a server added on first start when the list is empty. */
  readonly VITE_COMPOSE_SERVER?: string
  /** Web build: the Dex client id (default compose-web). */
  readonly VITE_OIDC_CLIENT_ID?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
