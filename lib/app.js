const { quit } = require('bare-tui')
const fs = require('bare-fs')
const os = require('bare-os')
const path = require('bare-path')
const crypto = require('bare-crypto')
const { Shell } = require('./shell')
const { Course } = require('./course')
const { complete } = require('./complete')
const { workshop: normalize, shellOptions } = require('./workshop')
const { store } = require('./store')
const t = require('./text')
const { wordAt, lastValue } = require('./clipboard')
const { Journal, journalFile, capture } = require('./journal')
const report = require('./report')
const { Feedback, KINDS } = require('./feedback')

// The screen: what to do next at the top, a terminal underneath.
//
// The terminal is the Shell; this draws it, feeds it keys, and after every
// command asks the course what the world looks like now. It is a bare-tui
// model (init, update, view), and also works with no Program behind it, which
// is how the tests drive it.

const SCROLLBACK = 1500

class App {
  // opts: state (file), keep (save between runs, default true), fresh (drop
  // what was saved, and its journal), speed (1 real time, 0 no pauses), journal (a Journal to
  // write to, in place of the one beside the state), restore (a saved
  // rehearsal to start from, in place of the state file's: what replay does)
  constructor(spec, opts = {}) {
    const w = (this.workshop = normalize(spec))
    this.opts = opts
    this.store = store(w.id, w.stateVersion)
    this.where = opts.state // the file progress is kept in
    this.keep = opts.keep !== false
    this.width = 80
    this.height = 24
    this.program = null
    this.drill = null

    const saved = opts.restore || (opts.fresh || !this.keep ? null : this.store.load(this.where))
    this.world = w.createWorld(saved ? saved.world : undefined)
    this.course = new Course(w, saved ? saved.course : undefined)
    this.stats = (saved && saved.stats) || { commands: 0, refused: 0, hints: 0, drills: 0 }
    if (saved && saved.drill) this.drill = saved.drill

    this.words = this._words()
    // One per terminal. `shell`, `input`, `cursor`, … on the App are the
    // focused terminal's (see the end of this file).
    this.terms = w.terminals.map((spec) => {
      const term = {
        id: spec.id,
        spec,
        shell: null,
        input: '',
        cursor: 0,
        at: null, // place in history while browsing it
        draft: '',
        cycle: null, // a tab completion being stepped through
        secret: '', // a password or answer being typed
        scroll: 0, // rows scrolled back
        unseen: false, // printed to while not in focus
        _view: null,
        ahead: [], // keys typed while a command ran: typed after it, as a terminal does
        run: null, // the command running here, as the journal knows it
        _rows: { width: 0, count: 0, lines: null, rows: [], at: [] }
      }
      term.shell = new Shell(this.world, {
        ...shellOptions(w, spec),
        speed: opts.speed,
        onChange: () => this._changed(term),
        onEdit: (file) => this._edit(file),
        words: this.words
      })
      return term
    })
    this.focus = 0
    this.zoom = false // ctrl+o: the focused terminal alone, full height
    // (text) → Promise<how>: puts text on the clipboard (lib/terminal.js gives
    // lib/clipboard.js's copy); null where there is none
    this.clipboard = opts.clipboard || null
    this.notice = null // a line for the status row until the next key
    if (saved) {
      this.terms.forEach((term, i) => {
        const own = (saved.terminals && saved.terminals[term.id]) || (i === 0 ? saved : null)
        if (!own) return
        term.shell.history = own.history || []
        Object.assign(term.shell.env, own.env || {})
        term.shell.lines = own.lines || []
        if (own.cwd) term.shell.cwd = own.cwd
      })
      const at = this.terms.findIndex((term) => term.id === saved.focus)
      if (at !== -1) this.focus = at
      this.shell.say(t.dim('── picked up where you left off · `reset` starts over ──'))
    } else {
      this._welcome()
    }

    // What happens, kept for a report (lib/journal.js): beside the state,
    // or in memory when nothing is saved.
    this.session = crypto.randomBytes(8).toString('hex')
    const file = this.keep ? journalFile(this.store.file(this.where)) : null
    // --fresh starts a new journal too: the old one's rehearsal is dropped, and
    // a report would begin with a session that is gone
    if (file && opts.fresh && !opts.journal) fs.rmSync(file, { force: true })
    this.journal = opts.journal || new Journal(file, {})
    this.journal.session = this.session
    // a password's stand-in in the journal, kept between runs as a salted
    // digest → stand-in (in the state file only), so the same password has the
    // same stand-in after a resume
    this._secrets =
      saved && saved.secrets
        ? { salt: saved.secrets.salt, known: { ...saved.secrets.known } }
        : { salt: crypto.randomBytes(16).toString('hex'), known: {} }
    let about = null
    if (file) {
      try {
        about = report.about(w)
      } catch {} // a folder that cannot be read: no versions, but a rehearsal
    }
    this._log('start', { resumed: !!saved, ...(file ? { about } : {}) })
    if (saved && this.journal.fresh && !opts.restore) this._log('snapshot', this._state(true))

    this.editor = null
    this.goals = this.course.check(this.world)
    this.goalsOf = this.course.step.id
    this.announced = this.goals.every((g) => g.done)
  }

  get several() {
    return this.terms.length > 1
  }

  // ctrl+t: the next terminal.
  _switch(by) {
    const n = this.terms.length
    this.focus = (this.focus + by + n) % n
    this.terms[this.focus].unseen = false
    this._save()
  }

  // ── bare-tui's three ────────────────────────────────────────────────────

  init() {
    return null
  }

  update(msg) {
    if (msg.type === 'resize') {
      this.width = msg.width
      this.height = msg.height
      return [this, null]
    }
    if (msg.type === 'ran') return [this, this._after(msg)]
    if (msg.type === 'leave') return [this, quit]
    if (msg.type === 'mouse') return [this, this._mouse(msg)]
    if (msg.type === 'notice') {
      this.notice = msg.text
      return [this, null]
    }
    if (msg.type !== 'key') return [this, null]
    this.notice = null
    if (msg.is('f2')) {
      this._feedback()
      return [this, null]
    }
    if (this.editor) return [this, this._editorKey(msg)]
    if (this.several && msg.is('ctrl+t')) {
      this._switch(1)
      return [this, null]
    }
    if (msg.is('ctrl+o')) {
      this.zoom = !this.zoom
      return [this, null]
    }
    // scrolling works whatever the terminal is doing
    const page = Math.max(1, this._paneOf(this.terms[this.focus]).h - 2)
    const by = msg.is('pageup')
      ? page
      : msg.is('pagedown')
        ? -page
        : msg.is('shift+up')
          ? 1
          : msg.is('shift+down')
            ? -1
            : 0
    if (by) return [this, this._scrollBy(by)]
    if (this.shell.busy) return [this, this._busyKey(msg)]
    return [this, this._promptKey(msg)]
  }

  view() {
    const w = this.width
    const h = this.height
    const rows = []
    this._drawnPanel = [] // the step's own column, as drawn (testing's panel())

    const step = this.course.step
    const place = `step ${this.course.index + 1} of ${this.course.steps.length}${step.act ? ' · ' + step.act : ''} `
    const name = ' ' + this.workshop.title + ' '
    const claim = t.dim(this.workshop.claim)
    let head = t.reverse(t.bold(name)) + ' ' + claim
    const gap = w - t.width(head) - place.length
    head =
      gap >= 1
        ? head + ' '.repeat(gap) + t.dim(place)
        : t.fit(t.reverse(t.bold(name)) + ' ' + t.dim(place), w)
    rows.push(head)

    const foot = this._foot(w)
    const rule = (label) => t.dim('──' + label + '─'.repeat(Math.max(0, w - label.length - 2)))
    if (this.editor) {
      // The editor takes the screen, as an editor does.
      rows.push(rule(this.editor.note ? ' note ' : ' editor '))
      rows.push(...this._editorRows(w, Math.max(1, h - rows.length - foot.length)))
    } else {
      const room = h - 1 - 1 - foot.length // header, rule, footer
      // zoomed: the step shrinks to its goals, the focused terminal takes the rest
      const panel = this.zoom ? 2 : Math.max(3, Math.min(room - 6, Math.floor(h * 0.5)))
      rows.push(...this._panel(w, panel))
      this._panes = []
      rows.push(...this._terminals(w, Math.max(2, h - rows.length - foot.length), rows.length))
    }
    rows.push(...foot)
    return rows
      .slice(0, h)
      .map((row) => (t.width(row) > w ? t.fit(row, w) : row))
      .join('\n')
  }

  // ── starting and stopping ───────────────────────────────────────────────

  _welcome() {
    const welcome = this.workshop.welcome
    const lines = typeof welcome === 'function' ? welcome(t) : welcome
    for (const line of lines) this.terms[0].shell.say(line)
    for (const term of this.terms) {
      const own = term.spec.welcome
      for (const line of (typeof own === 'function' ? own(t) : own) || []) term.shell.say(line)
    }
  }

  _changed(term = this.terms[this.focus]) {
    const shell = term.shell
    if (shell && shell.lines.length > SCROLLBACK) {
      shell.lines = shell.lines.slice(-SCROLLBACK + 200)
    }
    if (term !== this.terms[this.focus]) term.unseen = true
    // A command that settles into running until ctrl+c (a server) has done
    // what it does: say what that met now, not when it is stopped.
    const pending = shell && shell.pending
    if (pending && pending.kind === 'wait' && term.parked !== pending) {
      term.parked = pending
      this._result(term, null)
      this._review(shell)
    }
    if (this.program) this.program.send({ type: 'changed' })
  }

  // Every terminal, in a new world, where it started. Whatever ran stops.
  _resetAll(world) {
    for (const term of this.terms) {
      term.ahead = []
      term.shell.interrupt()
      term.shell.reset(world)
    }
  }

  _save() {
    if (!this.keep) return
    this.store.save(this.where, this._state())
  }

  // The rehearsal as it is saved. share: as it may go in a report (a
  // journal's snapshot): not what the terminals show or what was typed, not
  // the stand-ins' digests, and the world only as the workshop's shareState
  // gives it (null without one: a world can hold what is derived from a
  // password).
  _state(share = false) {
    const bare = share
    const own = (shell) => ({
      history: bare ? [] : shell.history.slice(-200),
      env: shell.env,
      lines: bare ? [] : shell.lines.slice(-400),
      cwd: shell.cwd
    })
    const first = own(this.terms[0].shell)
    const shareState = this.workshop.shareState
    return {
      world: !share
        ? this.world.state
        : typeof shareState === 'function'
          ? shareState(JSON.parse(JSON.stringify(this.world.state)))
          : null,
      ...(share ? {} : { secrets: this._secrets }),
      course: this.course.toJSON(),
      stats: this.stats,
      drill: this.drill,
      history: first.history,
      env: first.env,
      lines: first.lines,
      ...(this.several
        ? {
            terminals: Object.fromEntries(this.terms.map((term) => [term.id, own(term.shell)])),
            focus: this.terms[this.focus].id
          }
        : {})
    }
  }

  // ── the journal ─────────────────────────────────────────────────────────

  _log(type, data = {}, term = null) {
    return this.journal.append(type, data, {
      step: this.course.step.id,
      ...(term ? { term: term.id } : {})
    })
  }

  // A password's stand-in: the same for the same password, in this
  // rehearsal, across runs.
  _standIn(secret) {
    if (secret === '') return ''
    const { salt, known } = this._secrets
    const digest = crypto.pbkdf2(secret, salt, 20000, 16, 'sha256').toString('hex')
    if (!known[digest]) known[digest] = 'secret-' + (Object.keys(known).length + 1)
    return known[digest]
  }

  // The words whose arguments are the learner's own (a path, a note's text):
  // kept as the word alone, wherever they are in the line.
  _scrub(line) {
    return line
      .replace(/(^|[\s;&|(])report\s+[^\s;&|)]+/g, '$1report')
      .replace(/(^|[\s;&|(])feedback\s.*$/, '$1feedback')
  }

  // ── feedback and reports ────────────────────────────────────────────────

  // F2: a note about the step in hand, over whatever is on screen (an editor
  // included: it comes back when the note is kept or dropped).
  _feedback() {
    if (this.editor && this.editor.note) return
    const unmet = this.course.check(this.world).filter((g) => !g.done)
    this.editor = {
      note: true,
      form: new Feedback({ step: this.course.step.title, unmet: unmet.map((g) => g.label) }),
      under: this.editor
    }
  }

  _note({ kind, text }) {
    const term = this.terms[this.focus]
    this._log(
      'feedback',
      {
        kind,
        text,
        unmet: this.course
          .check(this.world)
          .filter((g) => !g.done)
          .map((g) => g.label),
        last: term.shell.history.slice(-5).map((line) => this._scrub(line))
      },
      term
    )
    term.shell.say(
      t.dim(
        `  note kept for "${this.course.step.title}" · \`report\` writes them to a file to send`
      )
    )
  }

  // → the report as an object (lib/report.js)
  report() {
    let facts = null
    try {
      facts = this.workshop.facts(this.world)
    } catch {}
    return report.build({
      about: report.about(this.workshop),
      entries: this.journal.entries(),
      course: this.course,
      facts,
      stats: this.stats,
      terminal: { width: this.width, height: this.height }
    })
  }

  // Where `report` writes when not told: beside the state, in reports/.
  _reportFile(given) {
    if (given) {
      const home = os.homedir()
      const p =
        given === '~' ? home : given.startsWith('~/') ? path.join(home, given.slice(2)) : given
      return path.resolve(os.cwd(), p)
    }
    const at = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13)
    return path.join(
      path.dirname(this.store.file(this.where)),
      'reports',
      `${this.workshop.id}-${at}.json`
    )
  }

  // ── the rehearsal's own words ───────────────────────────────────────────

  // The words the terminal answers that are not commands: hint, next, …
  _words() {
    const w = this.workshop
    const say = (io, text) => io.out(text)
    const words = {
      hint: (args, io) => {
        const h = this.course.hint(this.world)
        this.stats.hints++
        this._log(
          'hint',
          {
            goal: h.goal || null,
            text: h.text,
            command: h.command || null,
            terminal: h.terminal || null
          },
          this.terms[this.focus]
        )
        const there =
          h.terminal && this.several ? this.terms.find((x) => x.id === h.terminal) : null
        const away = there && there !== this.terms[this.focus]
        if (h.goal) {
          say(io, t.dim('  for: ' + h.goal + (there ? ` · in ${there.spec.title}` : '')))
        }
        say(io, '  ' + h.text)
        if (h.command) {
          if (away) say(io, t.dim(`  in ${there.spec.title} (ctrl+t switches terminal):`))
          say(io, '  ' + t.cyan(h.command === 'ctrl+c' ? 'press ctrl+c' : '$ ' + h.command))
        } else if (h.more) say(io, t.dim('  `hint` again shows the command.'))
      },
      task: (args, io) => {
        const step = this.course.step
        say(io, t.bold(`  ${step.title}`))
        for (const para of step.text) {
          for (const row of t.prose(para, Math.max(30, this.width - 4))) say(io, '  ' + row)
        }
        for (const g of this.course.check(this.world)) say(io, mark(g))
      },
      goals: (args, io) => {
        for (const g of this.course.check(this.world)) say(io, mark(g))
      },
      // copy: the last key or link on screen here, or the report's path when
      // nothing to copy came after it; copy report: that path; copy invite:
      // the one on the last line that says "invite"; copy <value>: that
      copy: (args, io, shell) => {
        const lines = shell.lines.map(t.strip)
        const word = args.join(' ')
        const sent = shell.reported
        if (sent && (word === 'report' || (!word && !lastValue(lines.slice(sent.at))))) {
          this._copy(sent.file)
          shell.say(t.dim('  copied ') + sent.file) // a path of theirs: never in a journal
          return
        }
        const value = !word
          ? lastValue(lines)
          : lastValue([word]) === word
            ? word
            : lastValue(lines.filter((l) => l.toLowerCase().includes(word.toLowerCase())))
        if (!value) {
          return say(
            io,
            t.dim(
              word ? `  No key or link on a line with "${word}" here.` : '  Nothing to copy yet.'
            )
          )
        }
        this._copy(value)
        say(io, t.dim('  copied ') + value)
      }
    }
    if (w.side) {
      words[w.side.word] = (args, io) => {
        for (const row of w.side.rows(this.world, Math.max(60, this.width - 2), true)) {
          say(io, row)
        }
      }
    }
    Object.assign(words, {
      steps: (args, io) => {
        this.course.steps.forEach((s, i) => {
          const here = i === this.course.index
          const line =
            `  ${String(i + 1).padStart(2)}. ${s.title}` + (s.act ? t.dim(`  · ${s.act}`) : '')
          say(
            io,
            here ? t.bold(line) + t.dim('  ← here') : i < this.course.index ? t.green(line) : line
          )
        })
      },
      slips: (args, io) => {
        const all = this.course.slips(this.world)
        if (all.length === 0) {
          return say(io, `  Nothing so far that ${w.tool} would have let through wrongly.`)
        }
        for (const s of all) say(io, t.yellow('  ! ') + s.text)
      },
      next: (args, io) => {
        if (!this._advance('word')) {
          say(io, '  Not yet. Still to do in this step:')
          for (const g of this.course.check(this.world).filter((g) => !g.done)) say(io, mark(g))
        }
      }
    })
    if (this.course.drill) {
      words.drill = (args, io) => {
        const inDrill = this.course.step.fresh
        if (!inDrill && !this.course.finished && args[0] !== 'yes') {
          return say(
            io,
            '  The drill starts in an empty world and drops this one. `drill yes` if that is what you want.'
          )
        }
        this._enter(this.course.restart())
      }
    }
    Object.assign(words, {
      // feedback: the note form (as F2); feedback [kind] <text>: that note, kept
      feedback: (args) => {
        if (this.opts.inert) return // a replay: the note is in the journal already
        if (!args.length) return this._feedback()
        const kinds = KINDS.map(([name]) => name)
        const first = args[0].replace(/:$/, '')
        const kind = args.length > 1 && kinds.includes(first) ? (args.shift(), first) : 'other'
        this._note({ kind, text: args.join(' ') })
      },
      report: (args, io, shell) => {
        if (this.opts.inert) return // a replay writes no files
        const rep = this.report()
        const file = this._reportFile(args[0])
        const json = JSON.stringify(rep, null, 2) + '\n'
        try {
          if (!args[0]) fs.mkdirSync(path.dirname(file), { recursive: true })
          fs.writeFileSync(file, json)
        } catch (err) {
          // through say: a path of theirs, never in a journal
          shell.say(t.cross + ' could not write ' + file + ': ' + err.message)
          return 1
        }
        // all of it through say: the rehearsal speaking, never in a command's output
        const p = report.preview(rep)
        shell.say(
          `  A report of this rehearsal: ${p.commands} commands, ${p.notes} note${p.notes === 1 ? '' : 's'}, ` +
            `${p.steps} step${p.steps === 1 ? '' : 's'} · ${Math.max(1, Math.round(json.length / 1024))} KB`
        )
        for (const row of t.prose(
          'It holds every command you typed here and what the rehearsal printed back, ' +
            'your notes, and which version of the workshop this is. Passwords you typed ' +
            'at a prompt are not in it, nor anything else from your machine.',
          Math.max(30, this.width - 4)
        )) {
          shell.say(t.dim('  ' + row))
        }
        shell.say('  ' + file)
        shell.say(
          t.dim(
            '  Send it to ' + (w.reportTo || "the workshop's authors") + '. `copy` copies the path.'
          )
        )
        shell.reported = { file, at: shell.lines.length } // for copy
      },
      help: (args, io) => {
        say(io, t.bold('  This terminal knows'))
        say(io, '  ' + this.shell.knows)
        for (const line of w.help) say(io, '  ' + line)
        say(io, '')
        say(
          io,
          t.bold('  Words of the rehearsal') +
            t.dim(' (not commands; they do not exist in a real terminal)')
        )
        say(io, '  hint    the next hint for this step: first a nudge, then the command')
        say(io, '  task    this step again, in full')
        if (w.side) say(io, '  ' + w.side.word.padEnd(8) + (w.side.help || ''))
        say(io, '  copy    the last key or link here, onto the clipboard; copy invite: the one on')
        say(
          io,
          '          the last line with "invite" (any word); copy report: the report\'s path;'
        )
        say(io, '          or click one')
        say(io, '  steps   where you are')
        say(
          io,
          '  feedback  a note about this step for the authors (or F2); feedback <text> keeps it'
        )
        say(io, '  report  write this rehearsal (commands, notes) to a file to send the authors')
        say(io, `  slips   mistakes so far that ${w.tool} itself did not stop`)
        say(io, '  next    go on to the next step (so does enter on an empty line)')
        if (this.course.drill) say(io, '  drill   ' + w.drillHelp)
        say(io, '  reset   throw this rehearsal away and start again')
        say(io, '  exit    leave; your place is kept')
        say(io, '')
        say(io, t.bold('  Keys'))
        say(io, '  tab / shift+tab   complete, and step through what fits')
        say(io, '  ↑ / ↓             earlier commands')
        say(io, '  pgup / pgdn       scroll back (shift+↑/↓ a line, or the mouse wheel)')
        say(io, '  ctrl+o            zoom: this terminal alone, full height (again: back)')
        say(io, '  ctrl+c            stop a running command · ctrl+d leave')
        say(io, '  F2                a note about this step, for the workshop authors')
        if (this.several) {
          say(
            io,
            '  ctrl+t            the next terminal: ' +
              this.terms.map((x) => x.spec.title).join(', ')
          )
          say(io, '  click             type in the terminal clicked')
        }
        say(io, '  a click on a key, link or path copies it to the clipboard')
        say(io, t.dim('  To select text with the mouse, hold shift (on a Mac, option or fn).'))
      },
      reset: (args, io) => {
        if (args[0] !== 'yes') {
          return say(io, '  This drops everything done so far. `reset yes` to do it.')
        }
        this.store.clear(this.where)
        this._log('reset')
        this.world = w.createWorld()
        this.course = new Course(w)
        this.stats = { commands: 0, refused: 0, hints: 0, drills: 0 }
        this.drill = null
        this._resetAll(this.world)
        for (const term of this.terms) {
          term.shell.history = []
          term.shell.lines = []
          term.shell.reported = null
        }
        this._welcome()
      },
      exit: () => {
        this._leaving = true
      },
      quit: () => {
        this._leaving = true
      }
    })
    for (const name of Object.keys(words)) words[name].hidden = name === 'quit'
    return words
  }

  // The words tab offers at the start of a line.
  get wordNames() {
    return Object.keys(this.words).filter((name) => !this.words[name].hidden)
  }

  // Move on, if the step in hand is done. → whether it did. via: 'enter' on
  // an empty line, or the 'word' next.
  _advance(via = 'enter') {
    if (!this.course.done(this.world)) return false
    if (this.course.finished) return true
    const from = this.course.step.id
    const step = this.course.next()
    this._log('step', { from, to: step ? step.id : null, via }, this.terms[this.focus])
    if (!step) {
      this._finish()
      return true
    }
    this._enter(step)
    return true
  }

  _enter(step) {
    if (!step) return
    if (step.fresh) {
      this.stats.drills++
      this._log('drill', { n: this.stats.drills })
      this.world = this.workshop.freshWorld(this.stats.drills)
      this._resetAll(this.world)
      this.drill = { commands: this.stats.commands, refused: this.stats.refused }
    }
    const n = this.course.index + 1
    // Every terminal shows where the course is.
    for (const term of this.terms) {
      const shell = term.shell
      shell.say('')
      shell.say(t.dim('── ') + t.bold(`step ${n}: ${step.title}`) + t.dim(' ──'))
      if (step.fresh) {
        shell.say(t.dim('   ' + (step.freshNote || 'a new, empty world: nothing from before')))
      }
    }
  }

  _finish() {
    this._log('finish')
    const p = (text) => this.shell.say(text)
    const { tool, finish } = this.workshop
    const all = this.course.slips(this.world)
    p('')
    p(t.bold(t.green('  ' + finish.headline)))
    if (this.drill) {
      const typed = this.stats.commands - this.drill.commands
      const refused = this.stats.refused - this.drill.refused
      p(`  ${typed} commands in the drill, ${refused} of them turned away.`)
    }
    if (all.length) {
      p(`  What ${tool} let through, and should not have been done:`)
      for (const s of all) p(t.yellow('  ! ') + s.text)
    } else p(`  Nothing slipped past that ${tool} would have let through wrongly.`)
    if (finish.after.length) {
      p('')
      for (const line of finish.after) p(line)
    }
    p('')
    p(
      t.dim('  How did it go? ') +
        '`report`' +
        t.dim(" writes this rehearsal to a file for the workshop's authors (F2 adds a note).")
    )
    p('')
    p(
      t.dim(
        this.course.drill
          ? '  `drill` runs it again in a new world. `exit` leaves.'
          : '  `exit` leaves.'
      )
    )
  }

  // ── after a command ─────────────────────────────────────────────────────

  _run(line) {
    this.stats.commands++
    this.scroll = 0
    const term = this.terms[this.focus]
    const name = line.trim().split(/\s+/)[0]
    const n = this.stats.commands
    const word = Object.hasOwn(this.words, name)
    this._log(
      'command',
      { n, line: this._scrub(line), cwd: term.shell.cwd, ...(word ? { word } : {}) },
      term
    )
    term.run = { n, word, from: term.shell.printed + 1, at: Date.now() } // + 1: the line echoed
    term.shell.run(line).then((code) => {
      if (this.program) this.program.send({ type: 'ran', code, term })
      else this._after({ code, term })
    })
  }

  _after(msg) {
    // What it says, it says where the command ran.
    const term = msg.term || this.terms[this.focus]
    const shell = term.shell
    if (msg.code && msg.code !== 130) this.stats.refused++
    this._result(term, msg.code)
    this._review(shell)
    if (this._leaving) {
      this._log('leave')
      return quit
    }
    return this._typeAhead(msg.term || this.terms[this.focus])
  }

  // How the command in `term` ended (code null: it runs on, until ctrl+c),
  // with what it printed since it started or last ran on.
  _result(term, code) {
    const run = term.run
    if (!run) return
    const out = run.word ? [] : capture(term.shell, run.from)
    this._log('result', { n: run.n, code, ms: Date.now() - run.at, out }, term)
    if (code === null) run.from = term.shell.printed
    else term.run = null
  }

  // Keys typed while the command ran, typed now: up to the next command
  // they start (the rest wait for that one).
  _typeAhead(term) {
    if (!term.ahead.length) return null
    const was = this.focus
    this.focus = this.terms.indexOf(term)
    let cmd = null
    while (term.ahead.length && !term.shell.busy && cmd !== quit) {
      cmd = this._promptKey(term.ahead.shift())
    }
    this.focus = was
    return cmd === quit ? quit : null
  }

  // What the world now meets: ticks, slips, "step done", where `shell` ran.
  _review(shell) {
    const same = this.goalsOf === this.course.step.id
    const before = this.goals
    const goals = (this.goals = this.course.check(this.world))
    this.goalsOf = this.course.step.id
    goals.forEach((g, i) => {
      if (g.done && !(same && before[i] && before[i].done)) {
        this._log('tick', { goal: g.label })
        shell.say(t.green('  ✔ ' + g.label))
      }
    })
    for (const slip of this.course.news(this.world)) {
      this._log('slip', { id: slip.id, text: slip.text })
      shell.say(t.yellow(`  ! ${this.workshop.tool} said nothing, but: `) + slip.text)
    }
    const done = goals.every((g) => g.done)
    if (done && !this.announced) {
      shell.say(
        this.course.index === this.course.steps.length - 1
          ? t.bold('  Step done.') + t.dim(' Enter on an empty line for the summary.')
          : t.bold('  Step done.') + t.dim(' Enter on an empty line goes on.')
      )
    }
    this.announced = done
    this._save()
  }

  // ── keys ────────────────────────────────────────────────────────────────

  _promptKey(msg) {
    const tabbing = msg.is('tab') || msg.is('shift+tab')
    if (!tabbing) this.cycle = null

    if (msg.is('enter')) {
      const line = this.input
      this.input = ''
      this.cursor = 0
      this.at = null
      if (line.trim() === '') {
        const before = this.course.index
        const was = this.course.finished
        if (this._advance() && (this.course.index !== before || this.course.finished !== was)) {
          this.goals = this.course.check(this.world)
          this.goalsOf = this.course.step.id
          this.announced = this.goals.every((g) => g.done)
          this._save()
        } else this.shell.print(t.dim(this.shell.prompt))
        this.scroll = 0
        return null
      }
      this._run(line)
      return null
    }
    if (tabbing) return this._tab(msg.is('shift+tab') ? -1 : 1)
    if (msg.is('ctrl+d')) {
      if (this.input === '') {
        this._save()
        this._log('leave')
        return quit
      }
      return null
    }
    if (msg.is('ctrl+c')) {
      if (this.input !== '') this.shell.print(t.dim(this.shell.prompt) + this.input + '^C')
      else this.shell.print(t.dim(this.shell.prompt) + t.dim('^C   (ctrl+d or `exit` leaves)'))
      this.input = ''
      this.cursor = 0
      this.at = null
      return null
    }
    if (msg.is('ctrl+l')) {
      this.shell.clear()
      return null
    }
    this.scroll = 0
    if (msg.is('up')) return this._recall(-1)
    if (msg.is('down')) return this._recall(1)
    if (msg.is('left') || msg.is('ctrl+b')) this.cursor = Math.max(0, this.cursor - 1)
    else if (msg.is('right') || msg.is('ctrl+f')) {
      this.cursor = Math.min(this.input.length, this.cursor + 1)
    } else if (msg.is('home') || msg.is('ctrl+a')) this.cursor = 0
    else if (msg.is('end') || msg.is('ctrl+e')) this.cursor = this.input.length
    else if (msg.is('backspace')) {
      if (this.cursor > 0) {
        this.input = this.input.slice(0, this.cursor - 1) + this.input.slice(this.cursor)
        this.cursor--
      }
    } else if (msg.is('delete')) {
      this.input = this.input.slice(0, this.cursor) + this.input.slice(this.cursor + 1)
    } else if (msg.is('ctrl+u')) {
      this.input = this.input.slice(this.cursor)
      this.cursor = 0
    } else if (msg.is('ctrl+k')) {
      this.input = this.input.slice(0, this.cursor)
    } else if (msg.is('ctrl+w')) {
      let i = this.cursor
      while (i > 0 && this.input[i - 1] === ' ') i--
      while (i > 0 && this.input[i - 1] !== ' ') i--
      this.input = this.input.slice(0, i) + this.input.slice(this.cursor)
      this.cursor = i
    } else if (t.printable(msg)) {
      this.input = this.input.slice(0, this.cursor) + msg.sequence + this.input.slice(this.cursor)
      this.cursor += msg.sequence.length
    }
    return null
  }

  _busyKey(msg) {
    const pending = this.shell.pending
    if (msg.is('ctrl+c')) {
      // as a terminal flushes its input on ctrl+c
      this.terms[this.focus].ahead = []
      this.secret = ''
      // what it was doing: a replay at full speed stops it at the same pause
      this._log(
        'interrupt',
        { during: pending ? pending.kind : 'busy', sleep: this.shell.sleeps },
        this.terms[this.focus]
      )
      this.shell.interrupt()
      return null
    }
    // A command at work (not asking anything): what is typed now is typed
    // when it ends, enter included, as a real terminal's type-ahead
    if (!pending || pending.kind === 'sleep') {
      this.terms[this.focus].ahead.push(msg)
      return null
    }
    if (pending.kind === 'enter') {
      if (msg.is('enter')) {
        this._log('enter', {}, this.terms[this.focus])
        this.shell.proceed()
      }
      return null
    }
    if (pending.kind !== 'password' && pending.kind !== 'ask') return null
    if (msg.is('enter')) {
      const text = this.secret
      this.secret = ''
      this._log(
        'ask',
        {
          label: t.strip(pending.label).trim(),
          kind: pending.kind,
          answer: pending.kind === 'password' ? this._standIn(text) : text
        },
        this.terms[this.focus]
      )
      this.shell.reply(text)
    } else if (msg.is('backspace')) this.secret = this.secret.slice(0, -1)
    else if (t.printable(msg)) this.secret += msg.sequence
    return null
  }

  _recall(by) {
    const history = this.shell.history
    if (history.length === 0) return null
    if (this.at === null) {
      if (by > 0) return null
      this.draft = this.input
      this.at = history.length - 1
    } else {
      this.at += by
      if (this.at >= history.length) {
        this.at = null
        this.input = this.draft
        this.cursor = this.input.length
        return null
      }
      if (this.at < 0) this.at = 0
    }
    this.input = history[this.at]
    this.cursor = this.input.length
    return null
  }

  // The mouse: the wheel scrolls the terminal under the pointer (the focused
  // one when it is over the step); a click on a terminal types in it. With
  // the mouse reported, selecting text takes shift (option on a Mac).
  _mouse(msg) {
    if (this.editor) return null
    const pane = (this._panes || []).find(
      (p) => msg.x >= p.x && msg.x < p.x + p.w && msg.y >= p.y && msg.y < p.y + p.h
    )
    if (msg.action === 'wheel') {
      const term = pane ? pane.term : this.terms[this.focus]
      term.scroll = Math.max(0, term.scroll + (msg.button === 'wheelup' ? WHEEL : -WHEEL))
      return null
    }
    if (msg.action === 'press' && msg.button === 'left' && pane) {
      const at = this.terms.indexOf(pane.term)
      if (at !== this.focus) this._switch(at - this.focus)
      // a key, link or path clicked: onto the clipboard
      const word = this._wordAt(pane, msg.x - pane.x, msg.y - pane.y - 1)
      if (word) this._copy(word)
    }
    return null
  }

  // The word drawn at a column and row of a pane's body, if it is long
  // enough to be worth copying. A word wrapped over rows is found whole.
  _wordAt(pane, col, row) {
    const term = pane.term
    const view = term._view
    const cache = term._rows
    if (!view || row < 0) return null
    const i = view.from + row
    if (i >= cache.rows.length) return null // the line being typed, or nothing
    const { line, start } = cache.at[i]
    const text = t.strip(term.shell.lines[line])
    const drawn = t.strip(cache.rows[i])
    return wordAt(text, start + Math.min(col, drawn.length - 1))
  }

  // Onto the clipboard, and say so on the status row.
  _copy(value) {
    if (!this.clipboard) {
      this.notice = t.dim(' no clipboard here')
      return
    }
    const what = value.length > 24 ? value.slice(0, 10) + '…' + value.slice(-6) : value
    this.notice =
      t.green(` copied ${what}`) + t.dim(` (${value.length} characters) · paste it anywhere`)
    Promise.resolve(this.clipboard(value)).then(
      (how) => {
        if (how === 'terminal' && this.program) {
          this.program.send({
            type: 'notice',
            text:
              t.green(` copied ${what}`) +
              t.dim(" through the terminal (OSC 52); if paste gives nothing, it doesn't allow that")
          })
        }
      },
      () => {}
    )
  }

  // Where a terminal was last drawn: { x, y, w, h }, title row included.
  _paneOf(term) {
    return (this._panes || []).find((p) => p.term === term) || { h: Math.floor(this.height / 2) }
  }

  _scrollBy(rows) {
    this.scroll = Math.max(0, this.scroll + rows)
    return null
  }

  _tab(by) {
    if (!this.cycle) {
      const found = complete(this.input, this.cursor, {
        shell: this.shell,
        world: this.world,
        words: this.wordNames
      })
      if (found.items.length === 0) return null
      this.cycle = {
        start: found.start,
        end: found.end,
        items: found.items,
        at: by > 0 ? 0 : found.items.length - 1
      }
    } else {
      const n = this.cycle.items.length
      this.cycle.at = (this.cycle.at + by + n) % n
    }
    const c = this.cycle
    const item = c.items[c.at]
    const only = c.items.length === 1
    // One thing fits: finish the word, as a shell does.
    const tail = this.input.slice(c.end)
    const value = item.value + (only && !item.open && !tail.startsWith(' ') ? ' ' : '')
    this.input = this.input.slice(0, c.start) + value + tail
    c.end = c.start + value.length
    this.cursor = c.end
    if (only) this.cycle = null
    return null
  }

  // ── the editor ──────────────────────────────────────────────────────────

  _edit(file) {
    const how = this.workshop.editors[file]
    return new Promise((resolve) => {
      this.editor = { file, form: how.open(this.world), save: how.save, resolve }
      this._changed()
    })
  }

  _editorKey(msg) {
    const result = this.editor.form.update(msg)
    if (result) this._closeEditor(result)
    return null
  }

  // result: 'save' or 'cancel'. value: what is saved (the form's, when not given)
  _closeEditor(result, value = this.editor.form.value()) {
    const ed = this.editor
    if (ed.note) {
      this.editor = ed.under
      if (result === 'save') this._note(value)
      return
    }
    this.editor = null
    const term = this.terms[this.focus]
    if (result === 'save') {
      let kept = null
      try {
        kept = JSON.parse(JSON.stringify(value))
      } catch {}
      this._log('edit', { file: ed.file, value: kept }, term)
      ed.save(this.world, value)
    } else this._log('edit', { file: ed.file, cancelled: true }, term)
    ed.resolve(result === 'save')
  }

  _editorRows(w, h) {
    const rows = this.editor.form.view(w, h)
    while (rows.length < h) rows.push('')
    return rows
  }

  // ── drawing ─────────────────────────────────────────────────────────────

  // The step: what, why, and the goals. With room, the side panel beside it.
  _panel(w, max) {
    const step = this.course.step
    const goals = this.goals
    const sideSpec = this.workshop.side
    const sw = sideSpec ? sideSpec.width || 50 : 0
    const side =
      sideSpec && w >= (sideSpec.minWidth || 118) && (!sideSpec.show || sideSpec.show(this.world))
        ? sideSpec.rows(this.world, sw, false)
        : null
    const tw = (side ? w - sw - 4 : w) - 2

    const body = []
    body.push(t.bold(' ' + step.title))
    const text = []
    step.text.forEach((para) => {
      for (const row of t.prose(para, tw)) text.push(' ' + row)
    })
    const marks = []
    for (const g of goals) {
      const rows = t.words(g.label, tw - 3)
      rows.forEach((row, i) =>
        marks.push(
          (i === 0 ? (g.done ? t.green(' ✔ ') : t.dim(' ○ ')) : '   ') +
            (g.done ? t.green(row) : row)
        )
      )
    }
    if (goals.every((g) => g.done)) {
      marks.push(t.bold(' Step done.') + t.dim(' Enter on an empty line goes on.'))
    }
    // Goals always show. The prose gives way when the screen is short.
    const room = Math.max(0, max - 1 - marks.length)
    if (text.length > room) {
      body.push(...text.slice(0, Math.max(0, room - 1)))
      if (room > 0) body.push(t.dim(' … ') + t.bold('task') + t.dim(' shows all of it'))
    } else body.push(...text)
    body.push(...marks)
    const left = body.slice(0, Math.max(max, 1 + marks.length))
    this._drawnPanel = left

    if (!side) return left
    const out = []
    const n = Math.max(left.length, Math.min(side.length, max))
    for (let i = 0; i < n; i++) {
      out.push(t.fit(left[i] || '', w - sw - 2) + t.dim('│ ') + (side[i] || ''))
    }
    return out
  }

  _rule(w, label) {
    return t.dim('──' + label + '─'.repeat(Math.max(0, w - t.width(label) - 2)))
  }

  // Where the terminals go: one, as it always was; several side by side by
  // machine (stacked within one) when they fit; else the focused one, with a
  // line naming the others.
  // `top` is the screen row it starts at, for the mouse (this._panes).
  _terminals(w, h, top = 0) {
    const focused = this.terms[this.focus]
    if (!this.several) {
      this._panes = [{ term: focused, x: 0, y: top, w, h }]
      const label = this.zoom
        ? ' terminal · zoomed: ctrl+o back · simulated '
        : ' terminal · simulated '
      return [this._rule(w, label), ...this._terminal(w, h - 1, focused, true)]
    }
    const columns = []
    const byMachine = new Map()
    for (const term of this.terms) {
      const key = term.spec.machine || term.id
      if (!byMachine.has(key)) {
        byMachine.set(key, [])
        columns.push(byMachine.get(key))
      }
      byMachine.get(key).push(term)
    }
    const cw = Math.floor((w - (columns.length - 1)) / columns.length)
    const body = h - 1
    const roomy = !this.zoom && cw >= MIN_COLUMN && columns.every((col) => body >= col.length * 4)
    if (!roomy) {
      this._panes = [{ term: focused, x: 0, y: top, w, h }]
      const tabs = this.terms
        .map((term) =>
          term === focused
            ? t.reverse(t.bold(' ' + term.spec.title + ' '))
            : t.dim(term.spec.title) + (term.unseen ? t.yellow('•') : '')
        )
        .join(t.dim(' · '))
      const how = this.zoom ? ' · ctrl+o all · ctrl+t switches ' : ' · ctrl+t switches · simulated '
      const line = t.fit(t.dim('── ') + tabs + t.dim(how), w)
      const fill = Math.max(0, w - t.width(line))
      return [line + t.dim('─'.repeat(fill)), ...this._terminal(w, body, focused, true)]
    }
    const drawn = columns.map((col, c) => {
      const weights = col.map((term) => term.spec.weight || 1)
      const total = weights.reduce((a, b) => a + b, 0)
      const rows = []
      let left = body
      col.forEach((term, i) => {
        const last = i === col.length - 1
        const size = last ? left : Math.max(4, Math.floor((body * weights[i]) / total))
        this._panes.push({ term, x: c * (cw + 1), y: top + 1 + rows.length, w: cw, h: size })
        left -= size
        rows.push(this._paneTitle(cw, term, term === focused))
        rows.push(...this._terminal(cw, size - 1, term, term === focused))
      })
      return rows
    })
    const out = [this._rule(w, ' terminals · simulated · ctrl+t switches ')]
    for (let i = 0; i < body; i++) {
      out.push(drawn.map((rows) => t.fit(rows[i] || '', cw)).join(t.dim('│')))
    }
    return out
  }

  _paneTitle(w, term, focused) {
    const shell = term.shell
    const running = shell.busy && shell.pending && shell.pending.kind === 'wait'
    let label = focused
      ? t.reverse(t.bold(' ' + term.spec.title + ' '))
      : t.dim(' ' + term.spec.title + ' ')
    if (running) label += t.dim('running ')
    if (term.scroll > 0) label += t.yellow(`↑${term.scroll} `)
    if (term.unseen && !focused) label += t.yellow('• ')
    const fill = Math.max(0, w - t.width(label) - 1)
    return t.dim('─') + label + t.dim('─'.repeat(fill))
  }

  // The scrollback, then the line being typed, as a terminal shows them.
  _terminal(w, h, term, focused) {
    const cache = term._rows
    const shell = term.shell
    const lines = shell.lines
    if (cache.width !== w || cache.lines !== lines || cache.count > lines.length) {
      cache.width = w
      cache.lines = lines
      cache.count = 0
      cache.rows = []
      cache.at = [] // for each row: { line, start }, the line it is from and where in it
    }
    for (; cache.count < lines.length; cache.count++) {
      let start = 0
      for (const row of t.wrap(lines[cache.count], w)) {
        cache.rows.push(row)
        cache.at.push({ line: cache.count, start })
        start += t.strip(row).length
      }
    }

    let live = []
    const pending = shell.pending
    const caret = (at) => (focused ? t.reverse(at) : at)
    if (!shell.busy) {
      const text = term.input
      const at = text.slice(term.cursor, term.cursor + 1) || ' '
      const line =
        t.dim(shell.prompt) + text.slice(0, term.cursor) + caret(at) + text.slice(term.cursor + 1)
      live = t.wrap(line, w)
    } else if (pending && pending.kind === 'password') {
      live = t.wrap(pending.label + '*'.repeat(term.secret.length) + caret(' '), w)
    } else if (pending && pending.kind === 'ask') {
      live = t.wrap(pending.label + term.secret + caret(' '), w)
    }

    const all = live.length ? cache.rows.concat(live) : cache.rows
    const maxScroll = Math.max(0, all.length - h)
    if (term.scroll > maxScroll) term.scroll = maxScroll
    const end = all.length - term.scroll
    term._view = { from: Math.max(0, end - h) } // for the mouse: which row is at the top
    const rows = all.slice(Math.max(0, end - h), end)
    while (rows.length < h) rows.push('')
    return rows
  }

  // Two rows, always: what is going on, and the keys.
  _foot(w) {
    if (this.editor) return ['', '']
    // What fits, the most needed first, drawn in this order.
    const parts = [
      [3, t.dim('tab complete')],
      [5, t.dim('↑ history')],
      ...(this.several
        ? [
            [1, t.dim('ctrl+t terminal')],
            [6, t.dim('ctrl+o zoom')]
          ]
        : [[7, t.dim('pgup scroll')]]),
      [0, t.bold('hint')],
      [4, t.bold('task')],
      ...(this.workshop.side ? [[4, t.bold(this.workshop.side.word)]] : []),
      [1, t.bold('help')],
      [2, t.bold('F2') + t.dim(' feedback')],
      [2, t.dim('ctrl+d leave')]
    ]
    const sep = t.dim(' · ')
    let shown = parts
    for (let drop = 7; drop > 0 && t.width(' ' + shown.map((p) => p[1]).join(sep)) > w; drop--) {
      shown = shown.filter((p) => p[0] < drop)
    }
    const keys = t.fit(' ' + shown.map((p) => p[1]).join(sep), w)
    let status = ''
    const pending = this.shell.pending
    if (this.notice) {
      status = this.notice
    } else if (this.cycle) {
      const c = this.cycle
      const item = c.items[c.at]
      if (c.items.every((i) => i.value.length <= 16)) {
        status = c.items
          .map((i, n) => (n === c.at ? t.reverse(' ' + i.value + ' ') : ' ' + i.value + ' '))
          .join('')
        if (item.note) status += t.dim('  ' + item.note)
      } else {
        status =
          t.dim(` tab ${c.at + 1}/${c.items.length}: `) +
          t.cyan(item.note || '') +
          t.dim('   tab next · shift+tab back')
      }
    } else if (this.scroll > 0) {
      status = t.dim(` scrolled back ${this.scroll} rows · pgdn or the wheel, or type, to return`)
    } else if (this.shell.busy) {
      if (pending && pending.kind === 'password') {
        status = t.dim(' type the password, then enter · ctrl+c stops')
      } else if (pending && pending.kind === 'ask') {
        status = t.dim(' type the answer, then enter · ctrl+c stops')
      } else if (pending && pending.kind === 'enter') {
        status = t.dim(' enter goes on · ctrl+c stops it')
      } else if (pending && pending.kind === 'wait') {
        status = t.dim(' running until you stop it: ctrl+c')
      } else {
        status = t.dim(' running…')
      }
    }
    return [t.fit(status, w), keys]
  }
}

// The narrowest a terminal is drawn beside another.
const MIN_COLUMN = 40

// Rows one notch of the mouse wheel scrolls.
const WHEEL = 3

// The focused terminal's own state, as the App's: the key handling above
// reads and writes this.input, this.shell, … without knowing there are several.
for (const key of ['shell', 'input', 'cursor', 'at', 'draft', 'cycle', 'secret', 'scroll']) {
  Object.defineProperty(App.prototype, key, {
    get() {
      return this.terms[this.focus][key]
    },
    set(value) {
      this.terms[this.focus][key] = value
    }
  })
}

function mark(goal) {
  return goal.done ? t.green('  ✔ ' + goal.label) : t.dim('  ○ ') + goal.label
}

module.exports = { App }
