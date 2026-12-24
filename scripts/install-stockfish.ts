/**
 * Download the latest official Stockfish release into engines/stockfish/.
 *
 *   npm run install-stockfish
 *
 * Stockfish is GPLv3 (https://github.com/official-stockfish/Stockfish). We run it as a
 * separate program; its license ships inside the downloaded archive.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ROOT } from '../src/config.ts'

process.chdir(ROOT) // the engines folder is the project's, wherever this is run

const TARGET_DIR = 'engines/stockfish'
/** Unpacked here first, so a failure leaves the engine already installed as it was. */
const NEW_DIR = 'engines/stockfish-new'
const OLD_DIR = 'engines/stockfish-old'

const platformAsset: Record<string, string> = {
  'win32-x64': 'stockfish-windows-x86-64-universal.zip',
  'win32-arm64': 'stockfish-windows-arm64-universal.zip',
  'linux-x64': 'stockfish-linux-x86-64-universal.tar.gz',
  'linux-arm64': 'stockfish-linux-arm64-universal.tar.gz',
  'darwin-x64': 'stockfish-macos-universal.tar.gz',
  'darwin-arm64': 'stockfish-macos-universal.tar.gz'
}

const assetName = platformAsset[`${process.platform}-${process.arch}`]
if (!assetName) throw new Error(`No Stockfish build known for ${process.platform}-${process.arch}`)

const latest = await fetch('https://api.github.com/repos/official-stockfish/Stockfish/releases/latest', {
  headers: { 'User-Agent': 'chess-audit-api-installer' }
})
if (!latest.ok) throw new Error(`GitHub replied with HTTP ${latest.status} when asked for the latest Stockfish. Try again later.`)
const release = (await latest.json()) as { tag_name: string; assets: { name: string; browser_download_url: string }[] }

const asset = release.assets.find((a) => a.name === assetName)
if (!asset) throw new Error(`Release ${release.tag_name} has no ${assetName}`)

console.log(`Downloading Stockfish ${release.tag_name} (${assetName})...`)
const response = await fetch(asset.browser_download_url)
if (!response.ok) throw new Error(`Download failed: ${response.status}`)

rmSync(NEW_DIR, { recursive: true, force: true })
mkdirSync(NEW_DIR, { recursive: true })
const archive = join(NEW_DIR, assetName)
writeFileSync(archive, Buffer.from(await response.arrayBuffer()))
// Windows' own tar.exe (bsdtar) reads .zip; a GNU tar earlier on PATH (Git Bash) does not.
const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
execFileSync(tar, ['-xf', assetName], { cwd: NEW_DIR })
rmSync(archive)

const unpacked = findBinary(NEW_DIR)
if (!unpacked) throw new Error('Could not find the Stockfish binary in the archive')
if (process.platform !== 'win32') chmodSync(unpacked, 0o755)
const binary = join(TARGET_DIR, relative(NEW_DIR, unpacked))
writeFileSync(join(NEW_DIR, 'VERSION'), `${release.tag_name}\n${binary}\n`)

rmSync(OLD_DIR, { recursive: true, force: true })
try {
  if (existsSync(TARGET_DIR)) renameSync(TARGET_DIR, OLD_DIR)
} catch (error) {
  throw new Error(`Could not replace the engine in ${TARGET_DIR}. Stop the API if it is running, then try again.`, { cause: error })
}
try {
  renameSync(NEW_DIR, TARGET_DIR)
} catch (error) {
  if (existsSync(OLD_DIR)) renameSync(OLD_DIR, TARGET_DIR)
  throw error
}
rmSync(OLD_DIR, { recursive: true, force: true })
console.log(`Installed: ${binary}`)

function findBinary(dir: string): string | null {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      const found = findBinary(path)
      if (found) return found
    } else if (/^stockfish.*?(\.exe)?$/i.test(name) && !/\.(zip|gz|txt|md)$/i.test(name)) {
      return path
    }
  }
  return null
}

if (!existsSync(binary)) process.exitCode = 1
