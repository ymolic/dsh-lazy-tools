/** Development only: link explicit local peer packages; never used by installed plugin code. */
import { mkdir, readdir, symlink, lstat, realpath, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

const root = process.argv[2]
if (!root) throw new Error('Usage: node scripts/link-harness.mjs <Harness checkout>')

const packages = {
  '@deepseek-ai/cordis': 'vendor/cordis',
  '@deepseek-ai/cordis-plugin-loader': 'vendor/loader',
  '@deepseek-ai/cordis-plugin-include': 'vendor/include',
  '@deepseek-ai/dsh-tools': 'packages/core/tools',
  '@deepseek-ai/dsh-session': 'packages/core/session',
  '@deepseek-ai/dsh-session-projection': 'packages/session/session-projection',
  '@deepseek-ai/dsh-system-prompt': 'packages/core/system-prompt',
  '@deepseek-ai/dsh-tool-executor-native': 'packages/core/tool-executor-native',
  '@deepseek-ai/dsh-scope': 'packages/core/scope',
  '@deepseek-ai/dsh-llm': 'packages/llm/llm',
  zod: 'node_modules/zod',
}

for (const [name, relative] of Object.entries(packages)) {
  const target = await realpath(resolve(root, relative))
  const dest = resolve(import.meta.dirname, '../node_modules', name)
  await mkdir(resolve(dest, '..'), { recursive: true })
  const existing = await lstat(dest).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (existing !== null) {
    if (!existing.isSymbolicLink()) {
      throw new Error(`Refusing to replace non-symlink dependency ${name}`)
    }
    const resolved = await realpath(dest).catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (resolved === target) {
      console.log(`Kept ${name}`)
      continue
    }
    await rm(dest, { recursive: true, force: true })
  }
  await symlink(target, dest, process.platform === 'win32' ? 'junction' : 'dir')
  console.log(`Linked ${name}`)
}

// Link esbuild from Harness pnpm store when present for `npm run build:client`
const pnpmStore = resolve(root, 'node_modules/.pnpm')
const storeEntries = await readdir(pnpmStore).catch(() => [])
const esbuildDir = storeEntries.filter(n => n.startsWith('esbuild@')).sort().pop()
if (esbuildDir) {
  const esbuildTarget = await realpath(resolve(pnpmStore, esbuildDir, 'node_modules/esbuild'))
  const esbuildDest = resolve(import.meta.dirname, '../node_modules/esbuild')
  const existing = await lstat(esbuildDest).catch(() => null)
  if (existing === null || existing.isSymbolicLink()) {
    if (existing !== null) await rm(esbuildDest, { recursive: true, force: true })
    await symlink(esbuildTarget, esbuildDest, process.platform === 'win32' ? 'junction' : 'dir')
    console.log('Linked esbuild')
  }
}
