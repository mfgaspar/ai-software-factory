// Bundle the Electron main process and preload (app/electron) into dist-electron/ with esbuild.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const watch = process.argv.includes('--watch')

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: true,
  logLevel: 'info',
  absWorkingDir: root,
  alias: { '@': path.join(root, 'src') },
  define: { 'import.meta.env': '{}' },
}

const entries = [
  { entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.cjs' },
  { entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.cjs' },
]

if (watch) {
  const { context } = await import('esbuild')
  for (const e of entries) await (await context({ ...common, ...e })).watch()
} else {
  await Promise.all(entries.map((e) => build({ ...common, ...e })))
}
