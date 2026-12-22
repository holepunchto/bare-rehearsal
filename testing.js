const { KeyMsg, style } = require('bare-tui')
const KeyDecoder = require('bare-ansi-escapes/key-decoder')
const { Shell } = require('./lib/shell')
const { Course } = require('./lib/course')
const { App } = require('./lib/app')
const { workshop: normalize, lint, shellOptions } = require('./lib/workshop')
const text = require('./lib/text')

// Driving a workshop without a person: for its tests, and for
// `bare-rehearsal check`, which is how an agent sees whether a workshop works.
//
//   rig(workshop)     a world, a shell on it, a course; sh(line) runs a line
//   screen(workshop)  an App with no terminal behind it; type(keys) presses keys
//   walk(workshop)    follow the course's own hints from the first step
//   fits(workshop)    draw the screen at sizes from 40x10 to 200x50
//   check(workshop)   lint + walk + fits: → { ok, problems, log }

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
  const f = () => app.workshop.facts(app.world)
  // ctrl+t until the terminal with that id has focus.
  async function focus(id) {
    for (let i = 0; i < app.terms.length && app.terms[app.focus].id !== id; i++) {
      await type('\x14')
    }
    if (app.terms[app.focus].id !== id) throw new Error('no terminal called ' + id)
  }
  return { app, type, resize, rows, shown, f, focus }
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

module.exports = { rig, walk, screen, fits, check, strip, SIZES }
