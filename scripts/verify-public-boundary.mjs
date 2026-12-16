import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Match classes of private data without embedding sensitive examples in the rules.
const rules = new Map([
  ['network address', /\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}(?:\d{1,3}\b|(?=\s|$|["']))/m],
  ['host alias', /\bof(?:\d+|-[a-z]+-node)\b/i],
  ['private route', /[/\\]interna[l][/\\]/i],
  ['nonpublic identifier', /k(?:dt|type)[_-]?id/i],
  ['private repository', /obsidian[-_ %]+(?:20)?gbrain|obsidian[-_ %]+(?:20)?gbrian|[/\\]Users[/\\][^/\\\s]+[/\\]/i],
  ['private key', /BEGIN\s+(?:[A-Z0-9]+ )*PRIVATE\s+KEY/i],
  ['access token', /ofc_cli_[a-z0-9_.~-]+/i],
  ['publishing credential', /(?:npm_|gh[pousr]_)[a-z0-9]{24,}/i],
  ['merchant credential', /(?:merchant|mch|api|app)[_-]?(?:v3)?(?:key|secret|password)["']?\s*[:=]\s*["']?[a-z0-9_+/-]{8,}/i],
])

const files = new Set()
function collect(path) {
  const status = lstatSync(path)
  if (status.isDirectory()) {
    for (const entry of readdirSync(path)) collect(join(path, entry))
  } else files.add(path)
}

const git = args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
const paths = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0')
for (const path of paths) if (path && existsSync(path)) files.add(path)
for (const dir of ['bin', 'src', 'dist']) if (existsSync(dir)) collect(dir)

let failures = 0
function scan(label, value) {
  for (const [name, pattern] of rules) {
    if (pattern.test(value)) {
      console.error(label + ' failed public boundary check (' + name + ')')
      failures++
    }
  }
}

for (const path of files) {
  const status = lstatSync(path)
  const label = [...rules.values()].some(rule => rule.test(path)) ? '[redacted path]' : JSON.stringify(path)
  scan(label, path)
  if (!status.isFile()) {
    console.error(label + ' is not a regular distribution file')
    failures++
  } else scan(label, readFileSync(path, 'utf8'))
}
// A staged version may differ from the working copy.
for (const path of git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).split('\0')) {
  if (path) scan('[staged file]', path + '\n' + git(['show', ':' + path]))
}
if (!files.size || failures) process.exitCode = 1
else console.log('Public boundary passed for ' + files.size + ' files.')
