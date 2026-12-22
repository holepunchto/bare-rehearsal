const fs = require('bare-fs')
const path = require('bare-path')
const crypto = require('bare-crypto')
const { workshop: normalize } = require('./workshop')

// A report: one rehearsal's journal (lib/journal.js), with what it ran on,
// in one file the learner can send. And its digest: the same report read for
// a person (or Claude) looking for where the learner got stuck.
//
//   about(workshop)          → what this rehearsal is, at which version
//   build({ ... })           → the report object (see docs/reports.md)
//   digest(report)           → markdown
//   commit(dir), fingerprint(dir, pkg)

const REPORT = 1

// ── what it ran on ─────────────────────────────────────────────────────────

function about(spec) {
  const w = normalize(spec)
  const src = w.source || null
  const pkg = src && src.package ? src.package : null
  const own = path.join(__dirname, '..')
  const mine = require('../package.json')
  return {
    workshop: { id: w.id, title: w.title, stateVersion: w.stateVersion },
    package: pkg ? { name: pkg.name, version: pkg.version } : null,
    commit: src && src.dir ? commit(src.dir) : null,
    fingerprint: src && src.dir ? safely(() => fingerprint(src.dir, pkg)) : null,
    tool: { name: w.tool, version: w.toolVersion || null },
    rehearsal: {
      version: mine.version,
      commit: commit(own),
      fingerprint: safely(() => fingerprint(own, mine))
    },
    platform: { os: Bare.platform, arch: Bare.arch, bare: Bare.version }
  }
}

function safely(fn) {
  try {
    return fn()
  } catch {
    return null
  }
}

// The checkout's commit, read from .git (no git needed). null when not a
// checkout (installed from npm, or a Pear build).
function commit(dir) {
  try {
    let git = path.join(dir, '.git')
    if (fs.statSync(git).isFile()) {
      // a worktree: .git says where its git dir is
      const line = fs.readFileSync(git, 'utf8').trim()
      git = path.resolve(dir, line.replace(/^gitdir: /, ''))
    }
    const head = fs.readFileSync(path.join(git, 'HEAD'), 'utf8').trim()
    if (!head.startsWith('ref: ')) return head
    const ref = head.slice(5)
    const common = commonDir(git)
    for (const base of [git, common]) {
      try {
        return fs.readFileSync(path.join(base, ref), 'utf8').trim()
      } catch {}
    }
    const packed = fs.readFileSync(path.join(common, 'packed-refs'), 'utf8')
    const found = packed.split('\n').find((l) => l.endsWith(' ' + ref))
    return found ? found.slice(0, 40) : null
  } catch {
    return null
  }
}

function commonDir(git) {
  try {
    return path.resolve(git, fs.readFileSync(path.join(git, 'commondir'), 'utf8').trim())
  } catch {
    return git
  }
}

// sha256 over the files the package ships (package.json's `files`, or the
// folder), in path order: the same source gives the same fingerprint, from a
// checkout, npm or a Pear build alike.
function fingerprint(dir, pkg = null) {
  const roots = pkg && Array.isArray(pkg.files) ? [...pkg.files, 'package.json'] : ['.']
  const files = new Set()
  for (const root of roots) walk(dir, root, files)
  if (files.size === 0) return null
  const hash = crypto.createHash('sha256')
  for (const rel of [...files].sort()) {
    hash.update(rel + '\0')
    hash.update(fs.readFileSync(path.join(dir, rel)))
    hash.update('\0')
  }
  return 'sha256:' + hash.digest('hex')
}

function walk(dir, rel, out) {
  const full = path.join(dir, rel)
  let stat
  try {
    stat = fs.statSync(full)
  } catch {
    return
  }
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(full)) {
      // what npm never packs: dot files (.git, .DS_Store), editors' leftovers
      if (name === 'node_modules' || name.startsWith('.') || /(\.swp|\.orig|~)$/.test(name)) {
        continue
      }
      walk(dir, rel === '.' ? name : rel + '/' + name, out)
    }
  } else if (stat.isFile()) out.add(rel.replace(/^\.\//, ''))
}

// ── the report ─────────────────────────────────────────────────────────────

// → the report object. entries: the journal; course: the Course now.
function build({ about, entries, course, facts, stats, terminal }) {
  const starts = entries.filter((e) => e.type === 'start')
  const label = (g) => {
    if (typeof g.label !== 'function') return g.label
    try {
      return g.label(facts)
    } catch {
      return '(a goal)'
    }
  }
  return {
    report: REPORT,
    created: new Date().toISOString(),
    session: {
      id: starts.length ? starts[0].session : null,
      runs: starts.length,
      started: entries.length ? entries[0].t : null,
      terminal
    },
    about,
    progress: {
      step: course.step.id,
      index: course.index,
      finished: course.finished,
      steps: course.steps.map((s) => ({
        id: s.id,
        title: s.title,
        goals: s.goals.map(label)
      }))
    },
    stats,
    journal: entries
  }
}

// What a report holds, in numbers, for the learner to see before sending it.
function preview(report) {
  const j = report.journal
  return {
    commands: j.filter((e) => e.type === 'command' && !e.word).length,
    notes: j.filter((e) => e.type === 'feedback').length,
    steps: new Set(j.map((e) => e.step).filter(Boolean)).size,
    bytes: JSON.stringify(report).length
  }
}

// ── the digest ─────────────────────────────────────────────────────────────

const STUCK_REFUSALS = 3
const STUCK_PAUSE = 3 * 60 * 1000
const CONTEXT = 6

// → markdown: versions, a row per step, the stuck points (each with the
// commands before it and what they printed), and every note.
function digest(report) {
  const j = report.journal || []
  const a = report.about || {}
  const out = []
  const p = (line = '') => out.push(line)
  // A command that ran on until ctrl+c has two results: one when it settled,
  // one when it ended. Read as one: the last code, all of the output.
  const results = new Map()
  for (const e of j) {
    if (e.type !== 'result') continue
    const key = e.session + ':' + e.n
    const before = results.get(key)
    results.set(key, before ? { ...e, out: [...(before.out || []), ...(e.out || [])] } : e)
  }
  const resultOf = (e) => results.get(e.session + ':' + e.n) || null
  const titles = new Map(
    ((report.progress && report.progress.steps) || []).map((s) => [s.id, s.title])
  )
  const commands = j.filter((e) => e.type === 'command' && !e.word)

  p(`# Rehearsal report: ${(a.workshop && a.workshop.title) || '?'}`)
  p()
  p(
    `- workshop: ${a.workshop ? a.workshop.id : '?'}` +
      (a.package ? ` (${a.package.name} ${a.package.version})` : '')
  )
  p(`- commit: ${a.commit || 'unknown'} · fingerprint: ${a.fingerprint || 'unknown'}`)
  if (a.tool) p(`- tool: ${a.tool.name}${a.tool.version ? ' ' + a.tool.version : ''}`)
  if (a.rehearsal) {
    p(
      `- bare-rehearsal: ${a.rehearsal.version}${a.rehearsal.commit ? ' (' + a.rehearsal.commit.slice(0, 7) + ')' : ''}`
    )
  }
  if (a.platform) p(`- platform: ${a.platform.os} ${a.platform.arch}, bare ${a.platform.bare}`)
  const s = report.session || {}
  p(
    `- session ${s.id || '?'}: ${s.runs || 0} run(s), from ${s.started || '?'} to ${report.created || '?'}`
  )
  if (report.progress) {
    const pr = report.progress
    p(
      `- reached: step ${pr.index + 1} of ${pr.steps.length} (${pr.step})${pr.finished ? ', finished' : ''}`
    )
  }
  p()

  // per step
  const steps = new Map()
  const row = (id) => {
    if (!steps.has(id)) {
      steps.set(id, {
        id,
        time: 0,
        commands: 0,
        refused: 0,
        hints: 0,
        slips: 0,
        notes: 0
      })
    }
    return steps.get(id)
  }
  // Time on a step: the gaps between its entries in one run (a night between
  // two runs is not time spent on it).
  let prev = null
  for (const e of j) {
    if (!e.step) continue
    const r = row(e.step)
    const at = Date.parse(e.t)
    if (prev && prev.session === e.session && prev.step === e.step) {
      r.time += at - Date.parse(prev.t)
    }
    prev = e
    if (e.type === 'command' && !e.word) {
      r.commands++
      const res = resultOf(e)
      if (res && refused(res)) r.refused++
    }
    if (e.type === 'hint') r.hints++
    if (e.type === 'slip') r.slips++
    if (e.type === 'feedback') r.notes++
  }
  p('## Steps')
  p()
  p('| step | time | commands | refused | hints | slips | notes |')
  p('| --- | --- | --- | --- | --- | --- | --- |')
  for (const r of steps.values()) {
    p(
      `| ${r.id}${titles.has(r.id) ? ': ' + titles.get(r.id) : ''} | ${minutes(r.time)} | ${r.commands} | ${r.refused} | ${r.hints} | ${r.slips} | ${r.notes} |`
    )
  }
  p()

  // stuck points
  const stuck = []
  let streak = []
  commands.forEach((e, i) => {
    const res = resultOf(e)
    const prev = commands[i - 1]
    if (res && refused(res) && (!streak.length || streak[0].step === e.step)) streak.push(e)
    else {
      if (streak.length >= STUCK_REFUSALS) {
        stuck.push({
          at: streak[streak.length - 1],
          why: `${streak.length} refused commands in a row`
        })
      }
      streak = res && refused(res) ? [e] : []
    }
    if (
      prev &&
      prev.step === e.step &&
      prev.session === e.session &&
      Date.parse(e.t) - Date.parse(prev.t) > STUCK_PAUSE
    ) {
      stuck.push({
        at: e,
        why: `${minutes(Date.parse(e.t) - Date.parse(prev.t))} with nothing typed, before this`
      })
    }
    const same = commands.slice(Math.max(0, i - 2), i + 1)
    if (i >= 2 && same.every((x) => x.line === e.line)) {
      stuck.push({ at: e, why: `the same command three times: ${e.line}` })
    }
  })
  if (streak.length >= STUCK_REFUSALS) {
    stuck.push({ at: streak[streak.length - 1], why: `${streak.length} refused commands in a row` })
  }
  // A hint goes a nudge, then the command; a goal that takes several
  // commands has several. The same command shown twice is the signal: they
  // saw it, and asked again.
  const hinted = new Map()
  for (const e of j.filter((x) => x.type === 'hint' && x.command)) {
    const key = e.session + '\n' + e.step + '\n' + e.command
    hinted.set(key, (hinted.get(key) || 0) + 1)
    if (hinted.get(key) === 2) {
      stuck.push({ at: e, why: `the same command hinted twice for "${e.goal}": ${e.command}` })
    }
  }
  for (const e of j.filter((x) => x.type === 'feedback')) {
    stuck.push({ at: e, why: `note (${e.kind}): ${e.text}` })
  }
  stuck.sort((x, y) => j.indexOf(x.at) - j.indexOf(y.at))

  p(`## Stuck points (${stuck.length})`)
  p()
  if (!stuck.length) {
    p(
      'None found by the rules (refusals in a row, long pauses, a repeated command, a hint shown twice, notes).'
    )
  }
  for (const point of stuck) {
    const e = point.at
    p(`### ${e.t} · step ${e.step}${e.term ? ' · ' + e.term : ''}`)
    p()
    p(point.why)
    p()
    const before = commands.filter((c) => j.indexOf(c) <= j.indexOf(e)).slice(-CONTEXT)
    if (before.length) {
      p('```')
      for (const c of before) {
        const res = resultOf(c)
        p(
          `${c.term ? '[' + c.term + '] ' : ''}$ ${c.line}${res ? `  → ${res.code === null ? 'running' : res.code}` : ''}`
        )
        for (const line of ((res && res.out) || []).slice(0, 8)) p('    ' + line)
        if (res && res.out && res.out.length > 8) p(`    … ${res.out.length - 8} more`)
      }
      p('```')
      p()
    }
  }

  const notes = j.filter((e) => e.type === 'feedback')
  p(`## Notes (${notes.length})`)
  p()
  for (const e of notes) {
    p(
      `- **${e.kind}** at step ${e.step} (${titles.get(e.step) || ''}): ${e.text.replace(/\n/g, ' / ')}`
    )
    if (e.unmet && e.unmet.length) p(`  - still to do: ${e.unmet.join('; ')}`)
  }
  return out.join('\n') + '\n'
}

function refused(res) {
  return res.code !== 0 && res.code !== 130 && res.code !== null
}

function minutes(ms) {
  if (!ms || ms < 0) return '0s'
  const s = Math.round(ms / 1000)
  return s < 90 ? `${s}s` : `${Math.round(s / 60)}m`
}

module.exports = { about, build, preview, digest, commit, fingerprint, REPORT }
