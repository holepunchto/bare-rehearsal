const fs = require('bare-fs')
const path = require('bare-path')
const t = require('./text')

// What happened in a rehearsal, in order: an append-only file of JSON lines
// next to the saved state (~/.<id>/state.journal.jsonl by default). It never
// leaves the machine on its own: `report` puts it in a file the learner
// sends (lib/report.js).
//
// Each entry is { t, session, step, term, type, ...data }:
//
//   start     a run of the rehearsal began: { resumed, about }
//   snapshot  the saved rehearsal when the journal began on one already
//             under way: { world, course, stats, … }, world only as the
//             workshop's shareState gives it (null without one)
//   command   a line typed: { n, line, cwd, word } (word: a rehearsal word
//             such as hint, not a command of the tool; `report` and
//             `feedback` are kept without what followed them)
//   result    how line n ended: { n, code, ms, out: [line] } (out: what the
//             command printed, trimmed, without the rehearsal's own lines;
//             answers as their prompt only). code null: it runs on, until
//             ctrl+c, and a later result has the rest.
//   interrupt ctrl+c, to what ran in `term`: { during: what it was doing
//             (sleep, password, ask, enter, wait, busy), sleep: pauses so far }
//   enter     enter, at a command waiting for it (io.enter)
//   ask       an answer to a prompt: { label, kind, answer }. A password is
//             never kept: its answer is a stand-in, secret-1, secret-2, …, the
//             same one for the same password in a rehearsal, across runs
//             (lib/app.js keeps a salted digest of each in the state, never
//             here), '' for none.
//   edit      an editor closed: { file, value } or { file, cancelled: true }
//   hint      { goal, text, command, terminal }
//   tick      a goal met: { goal }
//   slip      { id, text }
//   step      { from, to, via: 'enter' | 'word' }
//   drill     a drill began in fresh world n: { n }
//   reset, finish, leave
//   feedback  a note: { kind, text, unmet, last }
//
// With no file (nothing saved: --no-save, tests) the entries are kept in
// memory, so `report` still has them. The sink is the seam for live
// sessions: anything with append(entry) gets every entry too (a hypercore,
// say), see docs/reports.md.

const OUT_LINES = 40
const OUT_BYTES = 4096

class Journal {
  // file: where the entries go, or null to keep them in memory
  constructor(file = null, { session = null, sink = null, off = false } = {}) {
    this.file = file
    this.session = session
    this.sink = sink
    this.off = off
    this.memory = file ? null : []
    this.fresh = !file || !exists(file)
  }

  append(type, data = {}, where = {}) {
    if (this.off) return null
    const entry = { t: new Date().toISOString(), session: this.session, ...where, type, ...data }
    if (this.sink) this.sink.append(entry)
    if (this.memory) this.memory.push(entry)
    if (this.file) {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true })
        fs.appendFileSync(this.file, JSON.stringify(entry) + '\n')
      } catch {}
    }
    return entry
  }

  entries() {
    if (this.memory) return this.memory.slice()
    try {
      return fs
        .readFileSync(this.file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line)
          } catch {
            return null
          }
        })
        .filter(Boolean)
    } catch {
      return []
    }
  }
}

function exists(file) {
  try {
    fs.statSync(file)
    return true
  } catch {
    return false
  }
}

// The journal for a state file: state.json → state.journal.jsonl beside it.
function journalFile(stateFile) {
  const dir = path.dirname(stateFile)
  const base = path.basename(stateFile).replace(/\.json$/, '')
  return path.join(dir, base + '.journal.jsonl')
}

// What a shell printed from line number `from` (shell.printed, counted) to
// `to`, as a journal keeps it: the rehearsal's own lines left out, answers to
// prompts as their label only, colour stripped, and trimmed to the first and
// last lines when long.
function capture(shell, from, to = shell.printed) {
  const out = []
  const first = shell.printed - shell.lines.length // the number of lines[0]
  for (let i = Math.max(from, first); i < to; i++) {
    if (shell.own.some(([a, b]) => i >= a && i < b)) continue
    const label = shell.answers.get(i)
    out.push(t.strip(label !== undefined ? label : shell.lines[i - first]))
  }
  return trim(out)
}

function trim(lines) {
  let out = lines
  if (out.length > OUT_LINES) {
    const head = out.slice(0, OUT_LINES - 10)
    const tail = out.slice(-10)
    out = [...head, `… ${lines.length - head.length - tail.length} lines …`, ...tail]
  }
  let bytes = 0
  const kept = []
  for (const line of out) {
    bytes += line.length + 1
    if (bytes > OUT_BYTES) {
      kept.push('… (cut at 4 KB)')
      break
    }
    kept.push(line)
  }
  return kept
}

// A journal that keeps nothing.
Journal.none = new Journal(null, { off: true })

module.exports = { Journal, journalFile, capture }
