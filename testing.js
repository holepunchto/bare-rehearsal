const { KeyMsg, style } = require('bare-tui')
const KeyDecoder = require('bare-ansi-escapes/key-decoder')
const { Shell } = require('./lib/shell')
const { Course } = require('./lib/course')
const { App } = require('./lib/app')
const { workshop: normalize, lint, shellOptions } = require('./lib/workshop')
const text = require('./lib/text')
const { Journal } = require('./lib/journal')

// Driving a workshop without a person: for its tests, and for
// `bare-rehearsal check`, which is how an agent sees whether a workshop works.
//
//   rig(workshop)     a world, a shell on it, a course; sh(line) runs a line
//   screen(workshop)  an App with no terminal behind it; type(keys) presses keys
//   walk(workshop)    follow the course's own hints from the first step
//   fits(workshop)    draw the screen at sizes from 40x10 to 200x50
//   check(workshop)   lint + walk + fits: → { ok, problems, log }
//   play(workshop)    a learner on the screen who reads every hint: the
//                     journal a real session would leave
//   replay(report, workshop)  a report's session again: → what differs

const strip = (s) => style.stripAnsi(s)

// opts: answers { label: answer } for prompts (default 'pw'), onWait (default:
// enter when waited for, ctrl+c when a command runs until stopped), onEdit
// (default: save what the editor's `auto(world)` gives), background.
//
// With several terminals (or `background: true`), a command that runs until
// ctrl+c is left running: sh() comes back with code null, and
// sh('ctrl+c', terminal) stops it. sh(line, terminal) runs a line in the
// terminal with that id (default: the first).
function rig(spec, opts = {}) {
  const w = normalize(spec)
  const world = opts.world || w.createWorld()
  const answers = opts.answers || {}
  const background = opts.background ?? w.terminals.length > 1
  const shells = {}
  const running = {} // terminal id → the run promise of what it leaves running
  const watch = {} // terminal id → called when its shell changes
  for (const term of w.terminals) {
    const shell = new Shell(world, {
      ...shellOptions(w, term),
      speed: 0,
      onAsk: (label) => (label in answers ? answers[label] : 'pw'),
      onWait: opts.onWait || (background ? null : (kind) => kind),
      onChange: () => watch[term.id] && watch[term.id](),
      onEdit:
        opts.onEdit ||
        ((file) => {
          const how = w.editors[file]
          if (!how || typeof how.auto !== 'function') return false
          how.save(shell.world, how.auto(shell.world))
          return true
        })
    })
    shells[term.id] = shell
  }
  const first = w.terminals[0].id
  const shell = shells[first]
  const course = new Course(w)

  const since = (s, from) => s.lines.slice(from).map(strip).join('\n')

  async function sh(line, id = first) {
    const s = shells[id]
    if (!s) throw new Error('no terminal called ' + id)
    const from = s.lines.length
    if (line === 'ctrl+c') {
      const run = running[id]
      delete running[id]
      s.interrupt()
      const code = run ? await run : 0
      return { code, out: since(s, from) }
    }
    if (s.busy) return { code: null, busy: true, out: `(${id} is still running something)` }
    const done = s.run(line)
    const code = await new Promise((resolve) => {
      let over = false
      const end = (value) => {
        if (over) return
        over = true
        watch[id] = null
        resolve(value)
      }
      done.then(end)
      watch[id] = () => {
        const pending = s.pending
        if (!pending) return
        if (pending.kind === 'enter') s.proceed()
        else if (pending.kind === 'wait') {
          running[id] = done
          end(null)
        }
      }
    })
    return { code, out: since(s, from + 1), ...(code === null ? { running: true } : {}) }
  }

  // Everything stops, and every terminal starts again in `fresh`.
  async function reset(fresh) {
    for (const id of Object.keys(running)) await sh('ctrl+c', id)
    for (const s of Object.values(shells)) {
      s.interrupt()
      s.reset(fresh)
    }
  }

  // Follow the course's own hints until it reaches the step called `id`.
  async function until(id, log) {
    for (let guard = 0; guard < 500; guard++) {
      if (course.step.id === id) return
      if (course.done(shell.world)) {
        if (!course.next()) return
        continue
      }
      let h = course.hint(shell.world)
      if (!h.command) h = course.hint(shell.world)
      if (!h.command) throw new Error('no command hinted at ' + course.step.id + ': ' + h.text)
      const res = await sh(h.command, h.terminal)
      if (log) log.push({ step: course.step.id, command: h.command, terminal: h.terminal, ...res })
    }
    throw new Error('stuck at ' + course.step.id)
  }
  return {
    workshop: w,
    get world() {
      return shell.world
    },
    shell,
    shells,
    running,
    course,
    sh,
    reset,
    until,
    f: () => w.facts(shell.world)
  }
}

// Walk the course by its hints, from the first step to the first fresh one
// (the drill has no hints) or the end. Then, if it stopped at a drill, prove
// the drill can be finished: in a fresh world, do every earlier step again by
// its hints and test the drill's goals.
// → { problems, log, reached, finished, drill: null | { unmet: [label], log } }
// `log` is the walk; `drill.log` is the replay in the fresh world.
//
// A problem is any of: a goal already met when its step begins (the step
// teaches nothing), a goal with no command in its hint, a hinted command the
// rehearsal refuses, a hint that does not move the world on, a slip on the
// hinted path (the hints themselves lead somewhere wrong), and a drill goal
// that doing everything again does not meet.
async function walk(spec, opts = {}) {
  const r = rig(spec, opts)
  const problems = []
  const log = []

  const arrive = (course) => {
    const step = course.step
    if (step.fresh) return
    course.check(r.world).forEach((g) => {
      if (g.done) problems.push(`${step.id}: "${g.label}" is already met when the step begins`)
    })
  }

  // Follow `course`'s hints until a fresh step or the end. → finished?
  async function follow(course, { check = true, into = log } = {}) {
    let last = null
    let repeats = 0
    if (check) arrive(course)
    for (let guard = 0; guard < (opts.limit || 500); guard++) {
      const step = course.step
      if (step.fresh) return false
      if (course.done(r.world)) {
        if (!course.next()) return true
        if (check) arrive(course)
        continue
      }
      let h = course.hint(r.world)
      if (!h.command) h = course.hint(r.world)
      if (!h.command) {
        problems.push(`${step.id}: no command in the hint for "${h.goal}" (${h.text})`)
        return false
      }
      const res = await r.sh(h.command, h.terminal)
      into.push({
        step: step.id,
        goal: h.goal,
        command: h.command,
        terminal: h.terminal,
        code: res.code,
        out: res.out
      })
      if (res.busy) {
        problems.push(
          `${step.id}: the hint for "${h.goal}" is for ${h.terminal}, which is still running something: ${h.command}`
        )
        return false
      }
      if (res.code !== 0 && res.code !== 130 && res.code !== null) {
        problems.push(
          `${step.id}: the hinted command was refused (exit ${res.code}): ${h.command}\n` +
            res.out
              .split('\n')
              .map((l) => '      ' + l)
              .join('\n')
        )
        return false
      }
      const key = step.id + '\n' + h.goal + '\n' + h.command + '\n' + h.terminal
      repeats = key === last ? repeats + 1 : 0
      last = key
      if (repeats >= 2) {
        problems.push(
          `${step.id}: "${h.goal}" is not met after running its hint three times: ${h.command}`
        )
        return false
      }
    }
    problems.push(`${course.step.id}: still not through after ${opts.limit || 500} commands`)
    return false
  }

  const finished = await follow(r.course)
  for (const slip of r.course.slips(r.world)) {
    problems.push(`a slip on the hinted path (${slip.id}): ${slip.text}`)
  }

  let drill = null
  const step = r.course.step
  if (!finished && step.fresh && problems.length === 0) {
    await r.reset(r.workshop.freshWorld(1))
    const ghost = new Course(r.workshop) // someone who knows the way
    const replayed = []
    const through = await follow(ghost, { check: false, into: replayed })
    const f = r.workshop.facts(r.world)
    const unmet = step.goals
      .filter((g) => {
        try {
          return !g.test(f)
        } catch {
          return true
        }
      })
      .map((g) => (typeof g.label === 'function' ? g.label(f) : g.label))
    drill = { unmet, log: replayed }
    if (!through && ghost.step.id !== step.id) {
      problems.push(
        `${step.id}: doing every earlier step again in a fresh world stopped at ${ghost.step.id}`
      )
    }
    for (const label of unmet) {
      problems.push(
        `${step.id}: "${label}" is not met by doing every earlier step again in a fresh world`
      )
    }
  }
  return { problems, log, reached: step.id, finished, drill, rig: r }
}

// An App with nothing behind it, and a way to press keys.
function screen(spec, opts = {}) {
  const app = new App(spec, { keep: false, speed: 0, ...opts })
  const decoder = new KeyDecoder()
  const keys = []
  decoder.on('data', (k) => keys.push(new KeyMsg(k)))
  const settle = () => new Promise((resolve) => setTimeout(resolve, 2))
  // Wait while a command runs on its own (not when it waits for the learner).
  async function idle() {
    for (let i = 0; i < 50 && app.shell.busy && !app.shell.pending && !app.editor; i++) {
      await settle()
    }
  }
  // Keys are pressed one at a time, and a key pressed while a command runs
  // waits for it, as typeahead does: 'jot init\rjot list\r' runs both.
  // `wait`: a lone escape is only told apart from a sequence after half a second.
  async function type(s, wait = 0) {
    decoder.write(Buffer.from(s))
    await settle()
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
    while (keys.length) {
      app.update(keys.shift())
      await idle()
    }
    await settle()
  }
  const resize = (width, height) => app.update({ type: 'resize', width, height })
  const rows = () => app.view().split('\n')
  const shown = () => rows().map(strip).join('\n')
  // The step panel as drawn now: its title, the text that fits, the goals.
  // Not the terminals, not a side panel, so a test of what the step says
  // cannot pass on what a command printed. Rows joined by spaces: a phrase
  // matches wherever the text wrapped.
  const panel = () => {
    app.view()
    return (app._drawnPanel || [])
      .map((row) => strip(row).trim())
      .join(' ')
      .replace(/\s+/g, ' ')
  }
  const f = () => app.workshop.facts(app.world)
  // ctrl+t until the terminal with that id has focus.
  async function focus(id) {
    for (let i = 0; i < app.terms.length && app.terms[app.focus].id !== id; i++) {
      await type('\x14')
    }
    if (app.terms[app.focus].id !== id) throw new Error('no terminal called ' + id)
  }
  return { app, type, resize, rows, shown, panel, f, focus }
}

const SIZES = [
  [40, 10],
  [60, 16],
  [80, 24],
  [124, 34],
  [200, 50]
]

// Draw the screen at every size, after some typing. → [problem]
async function fits(spec, opts = {}) {
  const s = screen(spec, opts)
  const problems = []
  for (const line of opts.lines || ['help', 'hint', 'hint', 'task', 'steps']) {
    await s.type(line + '\r')
  }
  for (const [w, h] of SIZES) {
    s.resize(w, h)
    const rows = s.rows()
    if (rows.length !== h) problems.push(`${w}x${h}: ${rows.length} rows drawn`)
    const wide = rows.filter((row) => text.width(row) > w).length
    if (wide) problems.push(`${w}x${h}: ${wide} rows wider than the screen`)
  }
  return problems
}

// Everything: → { ok, problems, log, reached, finished }
async function check(spec, opts = {}) {
  const problems = lint(spec)
  if (problems.length) {
    return { ok: false, problems, log: [], reached: null, finished: false, drill: null }
  }
  const walked = await walk(spec, opts)
  problems.push(...walked.problems)
  problems.push(...(await fits(spec, opts)))
  return {
    ok: problems.length === 0,
    problems,
    log: walked.log,
    reached: walked.reached,
    finished: walked.finished,
    drill: walked.drill
  }
}

// ── a session, played and played again ─────────────────────────────────────

// Answer what the screen is waiting for: an editor (with its `auto`), a
// prompt, enter. → whether anything was.
async function answer(s, opts = {}) {
  const app = s.app
  if (app.editor && !app.editor.note) {
    const how = app.workshop.editors[app.editor.file]
    if (how && typeof how.auto === 'function') app._closeEditor('save', how.auto(app.world))
    else app._closeEditor('cancel')
    await s.type('')
    return true
  }
  const pending = app.shell.pending
  if (!pending) return false
  if (pending.kind === 'enter') {
    await s.type('\r')
    return true
  }
  if (pending.kind === 'password' || pending.kind === 'ask') {
    const label = strip(pending.label).trim()
    const answers = opts.answers || {}
    await s.type((label in answers ? answers[label] : opts.password || 'pw') + '\r')
    return true
  }
  return false
}

// Follow the course on the screen as a learner who asks `hint` until it
// gives the command, and types it, would: from the first step to the first
// fresh one (the drill has no hints) or the end, or opts.until (a step id).
// → { s (the screen), problems }. Its journal: s.app.journal.entries().
async function play(spec, opts = {}) {
  const s = opts.screen || screen(spec, opts)
  const app = s.app
  const problems = []
  let last = null
  let repeats = 0
  // A terminal free to type in: another one, or this one stopped (a server
  // runs until ctrl+c, as a learner would stop it to go on).
  const free = async () => {
    if (!app.shell.busy) return
    const idle = app.terms.find((term) => !term.shell.busy)
    if (idle) await s.focus(idle.id)
    else await s.type('\x03')
  }
  let guard = 0
  for (; guard < (opts.limit || 500); guard++) {
    const step = app.course.step
    if (app.course.finished || (opts.until && step.id === opts.until)) break
    if (step.fresh && !opts.drill) break
    await free()
    if (app.course.done(app.world)) {
      await s.type('\r')
      continue
    }
    const hints = () => app.journal.entries().filter((e) => e.type === 'hint')
    await s.type('hint\r')
    let h = hints().pop()
    if (!h.command) {
      await s.type('hint\r')
      h = hints().pop()
    }
    if (!h.command) {
      problems.push(`${step.id}: no command hinted: ${h.text}`)
      break
    }
    const key = step.id + '\n' + h.goal + '\n' + h.command
    repeats = key === last ? repeats + 1 : 0
    last = key
    if (repeats >= 3) {
      problems.push(`${step.id}: "${h.goal}" not met after its hint, three times: ${h.command}`)
      break
    }
    if (h.terminal) await s.focus(h.terminal)
    if (h.command !== 'ctrl+c' && app.shell.busy) {
      problems.push(
        `${step.id}: the hint says to type in ${h.terminal || 'the terminal'}, which is busy`
      )
      break
    }
    await s.type(h.command === 'ctrl+c' ? '\x03' : h.command + '\r')
    for (let i = 0; i < 20; i++) {
      if (!(await answer(s, opts))) break
    }
  }
  if (guard === (opts.limit || 500)) {
    problems.push(`still at ${app.course.step.id} after ${guard} turns`)
  }
  return { s, problems }
}

// The words that change nothing a replay could check (`report` writes a
// file, `feedback` opens a form), and are not replayed.
const ASIDE = new Set(['report', 'feedback'])

// A report's session again, on the workshop as it is now: every command in
// its terminal, every answer, editor save, ctrl+c and enter, through drills
// and resets, and a resume where the learner left and came back. Then what
// differs from what the learner saw.
//
// report: a report (lib/report.js) or its journal. opts.normalize: (line) →
// line, for output that differs every run (keys, times); the workshop's
// `normalize` and a mask of long keys are used by default. opts.until:
// (entry, i) → true to stop before that entry, leaving the screen where the
// learner was then: how a test starts from their moment (compared only up
// to there).
//
// → { same, trace: { same, at, expected, got }, outputs: [{ n, line, term,
//     expected, got }], problems, journal, screen }
async function replay(report, spec, opts = {}) {
  const w = normalize(spec)
  const entries = Array.isArray(report) ? report : report.journal
  const out = new Journal(null)
  const problems = []
  const theirs = !Array.isArray(report) && report.about && report.about.workshop
  if (theirs && theirs.id && theirs.id !== w.id) {
    problems.push(`the report is for the workshop "${theirs.id}", and this is "${w.id}"`)
  }
  let s = null
  const make = (restore) => {
    if (s) s.app.journal = Journal.none // the run before is over, as its process was
    s = screen(w, { ...opts, journal: out, restore, inert: true })
    const size = report.session && report.session.terminal
    if (size && size.width) s.resize(size.width, size.height)
  }
  const at = (e) => {
    if (!e.term) return true
    const i = s.app.terms.findIndex((term) => term.id === e.term)
    if (i === -1) {
      problems.push(`no terminal called ${e.term} now`)
      return false
    }
    s.app.focus = i
    return true
  }
  let end = entries.length
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    const next = entries[i + 1]
    if (opts.until && opts.until(e, i)) {
      end = i
      break
    }
    if (e.type === 'start') {
      if (next && next.type === 'snapshot' && next.world === null) {
        problems.push(
          'the report begins part way, and its snapshot has no world (the workshop had no shareState when it was made): replayed from the start'
        )
        make(null)
      } else if (next && next.type === 'snapshot') make(next)
      else if (s && e.resumed) make(s.app._state())
      else {
        if (!s && e.resumed) problems.push('the report begins part way, with no snapshot')
        make(null)
      }
      continue
    }
    if (!s) make(null)
    const app = s.app
    if (e.type === 'command') {
      if (e.word && ASIDE.has(e.line.split(' ')[0])) continue
      if (!at(e)) continue
      if (app.editor) {
        problems.push(`an editor was open in the replay before: ${e.line}`)
        app._closeEditor('cancel')
      }
      if (app.shell.busy) {
        problems.push(`${e.term || 'the terminal'} was still busy before: ${e.line}`)
        continue
      }
      // stopped with ctrl+c in a pause: at full speed, stop it at that pause
      for (let k = i + 1; k < entries.length; k++) {
        const x = entries[k]
        if (x.session !== e.session) break
        if (x.type === 'result' && x.n === e.n && x.code !== null) break
        if (x.type === 'interrupt' && x.term === e.term) {
          if (x.during === 'sleep') app.shell.stopAtSleep = x.sleep
          else if (x.during === 'busy') app.shell.stopAtSleep = x.sleep + 1
          break
        }
      }
      await s.type(e.line + '\r')
      app.shell.stopAtSleep = 0
    } else if (e.type === 'ask') {
      if (!at(e)) continue
      const pending = app.shell.pending
      if (!pending || (pending.kind !== 'password' && pending.kind !== 'ask')) {
        problems.push(`nothing asked "${e.label}" in the replay`)
        continue
      }
      await s.type(e.answer + '\r')
    } else if (e.type === 'edit') {
      if (!at(e)) continue
      if (!app.editor || app.editor.note) {
        problems.push(`no editor open for ${e.file} in the replay`)
        continue
      }
      if (e.cancelled || e.value === null) app._closeEditor('cancel')
      else app._closeEditor('save', e.value)
      await s.type('')
    } else if (e.type === 'interrupt') {
      if (!at(e)) continue
      if (app.shell.busy) await s.type('\x03') // else: stopped at its pause already
    } else if (e.type === 'enter') {
      if (!at(e)) continue
      if (!app.shell.pending || app.shell.pending.kind !== 'enter') {
        problems.push('nothing waited for enter in the replay')
        continue
      }
      await s.type('\r')
    } else if (e.type === 'step' && e.via === 'enter') {
      if (!at(e)) continue
      await s.type('\r')
    }
  }
  if (!s) make(null)
  const result = compare(entries.slice(0, end), out.entries(), {
    normalize: opts.normalize || w.normalize,
    problems
  })
  return { ...result, screen: s }
}

// What two journals of the same session did differently.
function compare(expected, got, { normalize = null, problems = [] } = {}) {
  const mask = (line) =>
    (normalize ? normalize(line) : line).replace(/\b(?=[0-9a-z]*\d)[0-9a-z]{16,}\b/g, '<key>')
  const aside = (e) => e.type === 'command' && e.word && ASIDE.has(e.line.split(' ')[0])
  const skip = new Set()
  for (const e of expected.concat(got)) if (aside(e)) skip.add(e.session + ':' + e.n)
  const trace = (list) =>
    list
      .filter(
        (e) => !skip.has(e.session + ':' + e.n) || (e.type !== 'command' && e.type !== 'result')
      )
      .map((e) => {
        const where = e.term ? `[${e.term}] ` : ''
        if (e.type === 'command') return `${where}$ ${e.line}`
        if (e.type === 'result') return `${where}→ ${e.code === null ? 'runs on' : e.code}`
        if (e.type === 'tick') return `✔ ${e.goal}`
        if (e.type === 'slip') return `! ${e.id}`
        if (e.type === 'step') return `step ${e.from} → ${e.to}`
        if (e.type === 'ask') return `${where}? ${e.label}`
        // ctrl+c shows in the code, 130: at full speed a replay may stop a
        // command at its pause before the ctrl+c entry is reached
        if (['drill', 'reset', 'finish', 'enter', 'edit'].includes(e.type)) {
          return where + e.type
        }
        return null
      })
      .filter((x) => x !== null)
  const a = trace(expected)
  const b = trace(got)
  let first = -1
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      first = i
      break
    }
  }
  const results = (list) =>
    list.filter((e) => e.type === 'result' && !skip.has(e.session + ':' + e.n))
  const commands = new Map(
    expected.filter((e) => e.type === 'command').map((e) => [e.session + ':' + e.n, e])
  )
  const ra = results(expected)
  const rb = results(got)
  const outputs = []
  for (let i = 0; i < Math.min(ra.length, rb.length); i++) {
    const x = (ra[i].out || []).map(mask)
    const y = (rb[i].out || []).map(mask)
    if (x.join('\n') === y.join('\n')) continue
    const c = commands.get(ra[i].session + ':' + ra[i].n)
    outputs.push({
      n: ra[i].n,
      line: c ? c.line : null,
      term: ra[i].term || null,
      expected: ra[i].out,
      got: rb[i].out
    })
  }
  const same = first === -1
  return {
    same: same && outputs.length === 0 && problems.length === 0,
    trace: same
      ? { same }
      : {
          same,
          at: first,
          expected: a.slice(Math.max(0, first - 3), first + 3),
          got: b.slice(Math.max(0, first - 3), first + 3)
        },
    outputs,
    problems,
    journal: got
  }
}

module.exports = { rig, walk, screen, fits, check, play, replay, compare, strip, SIZES }
