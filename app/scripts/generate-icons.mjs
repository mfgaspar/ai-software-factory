import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') {
  throw new Error('Icon generation requires macOS sips and iconutil')
}

const appDir = resolve(fileURLToPath(new URL('..', import.meta.url)))
const sourcePath = resolve(appDir, '../design/brand/stedra-logo-vectorized.svg')
const source = readFileSync(sourcePath, 'utf8')
const originalViewBox = 'viewBox="0 0 1024 1024"'
if (!source.includes(originalViewBox)) {
  throw new Error(`Unexpected logo viewBox in ${sourcePath}`)
}
const originalBackground = '<rect id="Background" width="1024" height="1024" fill="#F6F6EE"/>'
if (!source.includes(originalBackground)) {
  throw new Error(`Unexpected logo background in ${sourcePath}`)
}

// Crop to the logo mark; the wordmark and tagline would be unreadable at icon sizes.
const iconSvg = source
  .replace(originalViewBox, 'viewBox="292 170 440 440"')
  .replace(originalBackground, '<rect id="Background" x="292" y="170" width="440" height="440" rx="97" fill="#F6F6EE"/>')
const svgPath = join(appDir, 'public/icon.svg')
const pngPath = join(appDir, 'build/icon.png')
writeFileSync(svgPath, iconSvg)
execFileSync('sips', ['-s', 'format', 'png', svgPath, '--out', pngPath])

const tempDir = mkdtempSync(join(tmpdir(), 'stedra-icons-'))
try {
  const iconset = join(tempDir, 'icon.iconset')
  mkdirSync(iconset)

  const sizes = [16, 32, 64, 128, 256, 512, 1024]
  for (const size of sizes) {
    const resized = join(tempDir, `${size}.png`)
    if (size === 1024) {
      copyFileSync(pngPath, resized)
    } else {
      execFileSync('sips', ['-z', String(size), String(size), pngPath, '--out', resized])
    }
  }

  for (const size of [16, 32, 128, 256, 512]) {
    copyFileSync(join(tempDir, `${size}.png`), join(iconset, `icon_${size}x${size}.png`))
    copyFileSync(join(tempDir, `${size * 2}.png`), join(iconset, `icon_${size}x${size}@2x.png`))
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(appDir, 'build/icon.icns')])

  const icoSizes = [16, 32, 48, 64, 128, 256]
  execFileSync('sips', ['-z', '48', '48', pngPath, '--out', join(tempDir, '48.png')])
  const images = icoSizes.map((size) => readFileSync(join(tempDir, `${size}.png`)))
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  for (let i = 0; i < images.length; i++) {
    const entry = 6 + i * 16
    header.writeUInt8(icoSizes[i] === 256 ? 0 : icoSizes[i], entry)
    header.writeUInt8(icoSizes[i] === 256 ? 0 : icoSizes[i], entry + 1)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(images[i].length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += images[i].length
  }
  writeFileSync(join(appDir, 'build/icon.ico'), Buffer.concat([header, ...images]))
} finally {
  rmSync(tempDir, { recursive: true, force: true })
}
