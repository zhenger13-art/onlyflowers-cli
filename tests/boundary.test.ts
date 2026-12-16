import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

it('checks ignored build output, untracked sources and staged changes without echoing matches', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'boundary-'))
  const script = resolve('scripts/verify-public-boundary.mjs')
  const check = () => spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' })
  const git = (...argv: string[]) => execFileSync('git', argv, { cwd })
  const sample = ['ofc', 'cli', 'synthetic'].join('_')
  try {
    git('init', '-q')
    mkdirSync(join(cwd, 'dist'))
    writeFileSync(join(cwd, '.gitignore'), 'dist/\n')
    expect(check().status).toBe(0)
    const file = join(cwd, 'dist', 'main.js')
    writeFileSync(file, sample)
    const hit = check()
    expect(hit.status).toBe(1)
    expect(hit.stderr).not.toContain(sample)
    writeFileSync(file, 'ok')
    const doc = join(cwd, 'README.md')
    writeFileSync(doc, ['BEGIN', 'PRIVATE', 'KEY'].join(' '))
    expect(check().status).toBe(1)
    git('add', 'README.md')
    writeFileSync(doc, 'ok')
    expect(check().status).toBe(1)
    git('add', 'README.md')
    expect(check().status).toBe(0)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
