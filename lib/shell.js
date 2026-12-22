const t = require('./text')

// A terminal that is not one.
//
// It runs lines as a shell would, with just enough shell for what a guide has
// you type: quotes, `$(...)`, `$NAME`, `NAME=value`, `|`, `;`, `&&`, `> file`
// (`>>` appends) and `#` comments. Each command is a *program*: a function the workshop
// supplies (`pear`, `npm`, …) or one of the few built in here (cat, ls, jq, …).
// Anything else is "command not found", with a line saying what this terminal
// knows.
//
// A program is `(args, io, shell) => exit code` (sync or async). `io` is:
//
//   io.out(text)          standard output: the screen, or what a pipe or `>` captures
//   io.err(text)          standard error: always the screen
//   io.stdin              what was piped in, or null
//   io.tty                false when output is piped or redirected
//   io.exit(code)         set the exit code without returning it (for paparam runners)
//   io.password(label)    ask for a line typed blind → Promise<string>
//   io.ask(label)         ask for a line, shown as typed → Promise<string>
//   io.sleep(ms)          pause; rejects with Interrupted on ctrl+c
//   io.untilInterrupt()   run until ctrl+c (rejects with Interrupted then)
//   io.enter(label)       print label, wait for enter: "the thing outside happened"
//
// A program may carry `.complete(tokens, prefix, ctx)` for tab completion and
// `.hidden = true` to keep it out of the first-word completions.

class Interrupted extends Error {}

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g

class Shell {
  // opts:
  //   programs   { name: program }: added to (and overriding) the built-ins
  //   prompt     the prompt, e.g. 'pear-pal $ ', or (shell) → prompt (one that
  //              follows shell.cwd)
  //   cwd        where it starts (what pwd prints). `cd` moves only if the
  //              world has isDir(path, shell); paths are absolute, with `~`
  //              as `home`
  //   home       what `~` stands for (default /home/you)
  //   id, title, machine   which terminal this is, when a workshop has several
  //              (runners read shell.machine and shell.cwd to know where they
  //              run)
  //   knows      one line: what this terminal knows (shown on command not found)
  //   env        (world) → { NAME: value }: the environment a world starts with
  //   editable   { file: true | 'note' }: true opens onEdit(file); a string is
  //              printed instead (say how that file is changed here)
  //   values     (world, kind, shell) → [{ value, note }]: things tab can offer
  //   files      (world, shell) → [{ value }]: what tab offers after cat, rm, an editor
  //   fallback   kinds tab offers after a command that has no completer
  //   commands   first words tab offers (default: every program not hidden)
  //   speed      1 real time, 0 no pauses (tests)
  //   words      { name: program }: words of the rehearsal (hint, next, …)
  //   onChange   () → called when anything on screen changed
  //   onEdit     (file) → Promise<saved?>: open the editor
  //   onAsk      (label) → answer: answer prompts without a person (tests)
  //   onWait     ('interrupt' | 'enter') → which key is "pressed" (tests)
  constructor(world, opts = {}) {
    this.world = world
    this.lines = [] // what is on screen
    this.reported = null // the last report written here: { file, at: its line }, for copy
    this.history = []
    this.env = {}
    this.busy = false
    this.pending = null // a prompt being answered, or a wait that ctrl+c ends
    this.speed = opts.speed ?? 1
    this.onChange = opts.onChange || noop
    this.onEdit = opts.onEdit || null
    this.onAsk = opts.onAsk || null
    this.onWait = opts.onWait || null
    this.words = opts.words || {}
    this.programs = { ...BUILTINS, ...(opts.programs || {}) }
    this.promptText = opts.prompt || '$ '
    this.home = opts.home || '/home/you'
    this.start = opts.cwd || '/home/you/project'
    this.cwd = this.start
    this.id = opts.id || 'main'
    this.title = opts.title || 'terminal'
    this.machine = opts.machine || null
    this.editable = opts.editable || {}
    this.values = opts.values || (() => [])
    this.files = opts.files || defaultFiles
    this.fallback = opts.fallback || []
    // The workshop's own programs first: they are what the learner is here for.
    const names = [...new Set([...Object.keys(opts.programs || {}), ...Object.keys(BUILTINS)])]
    this.commands = opts.commands || names.filter((name) => !this.programs[name].hidden)
    this.knows = opts.knows || this.commands.join(' · ')
    this.envOf = opts.env || (() => ({}))
    // Lines printed since the start, counted (lines itself is trimmed and
    // cleared), and which of them were not the command's own: what the
    // rehearsal printed (`own`, as [from, to) ranges) and answers to prompts
    // (`answers`, printed as their label only in a journal). See lib/journal.js.
    this.printed = 0
    // pauses (io.sleep) in the command running, counted; and the one to stop
    // at as ctrl+c did, when a session is replayed at full speed
    this.sleeps = 0
    this.stopAtSleep = 0
    this.own = []
    this.answers = new Map()
    this.reset(world)
  }

  get prompt() {
    return typeof this.promptText === 'function' ? this.promptText(this) : this.promptText
  }

  // A path as typed, made absolute from here: `~`, `.`, `..`.
  resolve(p = '.') {
    return resolvePath(this.cwd, String(p), this.home)
  }

  // ~/code for /home/you/code: how prompts show a folder.
  tilde(p = this.cwd) {
    return p === this.home
      ? '~'
      : p.startsWith(this.home + '/')
        ? '~' + p.slice(this.home.length)
        : p
  }

  print(text = '') {
    for (const line of String(text).split('\n')) {
      this.lines.push(line)
      this.printed++
    }
    this.onChange()
  }

  // Print what the rehearsal says, not the command: a journal leaves it out.
  say(text = '') {
    const from = this.printed
    this.print(text)
    this.own.push([from, this.printed])
    if (this.own.length > 500) this.own.splice(0, 250)
  }

  clear() {
    this.lines = []
    this.reported = null
    this.onChange()
  }

  // Start over in another world, where this terminal started.
  reset(world) {
    this.world = world
    this.env = { ...this.envOf(world) }
    this.cwd = this.start
  }

  // Run one line as typed. Resolves with its exit code.
  async run(line) {
    this.busy = true
    this.sleeps = 0
    this.print(t.dim(this.prompt) + line)
    if (line.trim() && this.history[this.history.length - 1] !== line) this.history.push(line)
    let code = 0
    try {
      code = await this._run(line, { tty: true, out: (text) => this.print(text) })
    } catch (err) {
      if (err instanceof Interrupted) {
        this.print('^C')
        code = 130
      } else {
        this.print(`${t.cross} ${err.message}`)
        code = 1
      }
    } finally {
      this.busy = false
      this.pending = null
      this.onChange()
    }
    return code
  }

  // ctrl+c
  // The command is still busy until its promise unwinds, but no longer waiting
  // for anything, so `pending` goes at once.
  interrupt() {
    const pending = this.pending
    this.pending = null
    if (pending) pending.reject(new Interrupted())
  }

  // The answer to what is being asked for.
  reply(text) {
    if (!this.pending || !this.pending.label) return
    const { kind, label, resolve } = this.pending
    this.pending = null
    // A password stays on screen as most tools leave it: a star a character.
    this.answers.set(this.printed, label)
    if (this.answers.size > 500) this.answers.delete(this.answers.keys().next().value)
    this.print(label + (kind === 'password' ? '*'.repeat(text.length) : text))
    resolve(text)
  }

  // enter, while a command waits for it
  proceed() {
    if (!this.pending || this.pending.kind !== 'enter') return
    const { resolve } = this.pending
    this.pending = null
    resolve()
  }

  // ── waiting ─────────────────────────────────────────────────────────────

  // Ask for a line: a password (typed blind) or an answer (shown).
  _ask(label, kind = 'password') {
    if (this.onAsk) {
      this.print(label)
      return Promise.resolve(this.onAsk(label))
    }
    return new Promise((resolve, reject) => {
      this.pending = { kind, label, resolve, reject }
      this.onChange()
    })
  }

  _sleep(ms) {
    this.sleeps++
    if (this.stopAtSleep && this.sleeps >= this.stopAtSleep) {
      this.stopAtSleep = 0
      return Promise.reject(new Interrupted())
    }
    if (this.speed === 0) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null
        resolve()
      }, ms * this.speed)
      this.pending = {
        kind: 'sleep',
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        }
      }
    })
  }

  _untilInterrupt() {
    if (this.onWait) return this._answer(this.onWait('interrupt'))
    return new Promise((resolve, reject) => {
      this.pending = { kind: 'wait', reject }
      this.onChange()
    })
  }

  _enter(label) {
    this.print(label)
    if (this.onWait) return this._answer(this.onWait('enter'))
    return new Promise((resolve, reject) => {
      this.pending = { kind: 'enter', resolve, reject }
      this.onChange()
    })
  }

  _answer(how) {
    return how === 'enter' ? Promise.resolve() : Promise.reject(new Interrupted())
  }

  // ── running a line ──────────────────────────────────────────────────────

  async _run(line, { tty, out }) {
    const lists = parse(line)
    let code = 0
    for (const list of lists) {
      if (list.op === '&&' && code !== 0) continue
      code = await this._pipeline(list.pipeline, { tty, out })
    }
    return code
  }

  async _pipeline(commands, { tty, out }) {
    let stdin = null
    let code = 0
    for (let i = 0; i < commands.length; i++) {
      const command = commands[i]
      const last = i === commands.length - 1
      const captured = []
      const toScreen = last && !command.redirect
      const io = {
        tty: tty && toScreen,
        stdin,
        out: toScreen ? out : (text) => captured.push(String(text)),
        err: (text) => this.print(text),
        exit: noop,
        password: (label) => this._ask(label),
        ask: (label) => this._ask(label, 'ask'),
        sleep: (ms) => this._sleep(ms),
        untilInterrupt: () => this._untilInterrupt(),
        enter: (label) => this._enter(label)
      }
      const argv = []
      for (const word of command.words) argv.push(await this._expand(word))
      code = await this._command(argv, io)
      const text = captured.length ? captured.join('\n').replace(ANSI, '') + '\n' : ''
      if (command.redirect) {
        const file = await this._expand(command.redirect)
        const before = command.append ? this.world.readFile(file, this) : null
        this.world.writeFile(file, (before || '') + text, { redirect: true, shell: this })
        if (code !== 0 && text) {
          this.print(note(`exit ${code}: what it printed, error included, went into ${file}`))
        }
      }
      stdin = text
    }
    return code
  }

  async _expand(word) {
    let text = ''
    for (const part of word) {
      if (part.t === 'lit') text += part.v
      else if (part.t === 'var') text += this.env[part.v] ?? ''
      else {
        const captured = []
        await this._run(part.v, { tty: false, out: (t) => captured.push(String(t)) })
        text += captured.join('\n').replace(ANSI, '').replace(/\n+$/, '')
      }
    }
    return text
  }

  async _command(argv, io) {
    if (argv.length === 0) return 0
    const [name, ...args] = argv
    const assign = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(name)
    if (assign && args.length === 0) {
      this.env[assign[1]] = assign[2]
      return 0
    }
    if (Object.hasOwn(this.words, name)) return (await this.words[name](args, io, this)) || 0
    const program = Object.hasOwn(this.programs, name) ? this.programs[name] : null
    if (!program) {
      io.err(`${name}: command not found`)
      io.err(t.dim('  this terminal knows: ' + this.knows))
      return 127
    }
    return (await program.call(this, args, io, this)) || 0
  }
}

// posix path resolution, enough for cd: absolute, ~, ., ..
function resolvePath(cwd, p, home) {
  let path = p === '~' || p.startsWith('~/') ? home + p.slice(1) : p
  if (!path.startsWith('/')) path = cwd + '/' + path
  const parts = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return '/' + parts.join('/')
}

// A line from the rehearsal itself, not from the tool being rehearsed.
const note = (text) => t.yellow('  (rehearsal) ') + text

function defaultFiles(world, shell) {
  return world
    .listFiles(shell)
    .filter((name) => !name.endsWith('/'))
    .map((value) => ({ value }))
}

// ── the built-in programs ───────────────────────────────────────────────────
// They need from the world: readFile(name) → text | null, writeFile(name,
// text, { redirect }), listFiles() → names (folders end in /), and optionally
// removeFile(name) → removed?, listDir(dir) → names | null.

const files = (tokens, prefix, { shell, world }) => shell.files(world, shell)

const BUILTINS = {
  cat(args, io, sh) {
    if (args.length === 0) {
      if (io.stdin !== null) io.out(io.stdin.replace(/\n$/, ''))
      return 0
    }
    let code = 0
    for (const file of args) {
      const text = sh.world.readFile(file, sh)
      if (text === null) {
        io.err(`cat: ${file}: No such file or directory`)
        code = 1
      } else io.out(text.replace(/\n$/, ''))
    }
    return code
  },

  ls(args, io, sh) {
    const dir = args.find((a) => !a.startsWith('-'))
    if (dir && dir !== '.') {
      const list = sh.world.listDir ? sh.world.listDir(dir, sh) : null
      if (!list) {
        io.err(`ls: cannot access '${dir}': No such file or directory`)
        return 2
      }
      io.out(list.join('  '))
      return 0
    }
    io.out(sh.world.listFiles(sh).join('  '))
    return 0
  },

  rm(args, io, sh) {
    for (const file of args.filter((a) => !a.startsWith('-'))) {
      if (!sh.world.removeFile || !sh.world.removeFile(file, sh)) {
        io.err(`rm: cannot remove '${file}': No such file or directory`)
        return 1
      }
    }
    return 0
  },

  echo(args, io) {
    io.out(args.join(' '))
    return 0
  },

  pwd(args, io, sh) {
    io.out(sh.cwd)
    return 0
  },

  cd(args, io, sh) {
    if (typeof sh.world.isDir !== 'function') {
      io.err(note('Everything here happens in the project folder.'))
      return 0
    }
    const target = args.find((a) => !a.startsWith('-')) || '~'
    const to = sh.resolve(target)
    if (!sh.world.isDir(to, sh)) {
      io.err(`cd: ${target}: No such file or directory`)
      return 1
    }
    sh.cwd = to
    return 0
  },

  clear(args, io, sh) {
    sh.clear()
    return 0
  },

  export(args, io, sh) {
    for (const pair of args) {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(pair)
      if (m) sh.env[m[1]] = m[2]
    }
    return 0
  },

  jq(args, io, sh) {
    const raw = args.includes('-r')
    const rest = args.filter((a) => !a.startsWith('-'))
    const filter = rest[0] ?? '.'
    let input = io.stdin
    if (rest[1]) {
      input = sh.world.readFile(rest[1], sh)
      if (input === null) {
        io.err(`jq: error: Could not open ${rest[1]}: No such file or directory`)
        return 2
      }
    }
    if (input === null) {
      io.err(note("jq reads what is piped into it: … --json | jq -r '…'"))
      return 2
    }
    try {
      for (const value of jq(filter, input)) {
        if (raw && typeof value === 'string') io.out(value)
        else io.out(JSON.stringify(value, null, 2))
      }
    } catch (err) {
      io.err('jq: error: ' + err.message)
      return err.exit || 5
    }
    return 0
  }
}

BUILTINS.cat.complete = files
BUILTINS.rm.complete = files
BUILTINS.jq.complete = (tokens, prefix, ctx) =>
  tokens.length > 0 ? files(tokens, prefix, ctx) : []
for (const name of ['rm', 'pwd', 'cd', 'export']) BUILTINS[name].hidden = true

// An editor opens a file the workshop made editable, in a form of its own.
for (const editor of ['nano', 'vi', 'vim', 'edit', 'code']) {
  const edit = async function (args, io, sh) {
    const file = (args.find((a) => !a.startsWith('-')) || '').replace(/^\.\//, '')
    const how = Object.hasOwn(sh.editable, file) ? sh.editable[file] : null
    if (how === true && sh.onEdit) {
      const saved = await sh.onEdit(file)
      io.err(t.dim(saved ? `  ${file} saved` : `  ${file} left as it was`))
      return 0
    }
    if (typeof how === 'string') {
      io.err(note(how))
      return 1
    }
    const open = Object.keys(sh.editable).filter((f) => sh.editable[f] === true)
    io.err(
      note(
        open.length
          ? `The file to edit here is ${open.join(' or ')}: ${editor} ${open[0]}`
          : 'There is nothing to edit here.'
      )
    )
    return 1
  }
  edit.complete = files
  edit.hidden = editor !== 'nano'
  BUILTINS[editor] = edit
}

// ── just enough jq ──────────────────────────────────────────────────────────
// Paths (.data.request), select(.tag == "final"), and pipes between them, over
// one JSON value per line: what it takes to pick a field out of --json output.

function jq(filter, input) {
  const values = []
  const lines = input.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    try {
      values.push(JSON.parse(lines[i]))
    } catch {
      const err = new Error(`parse error: Invalid literal at line ${i + 1}, column 1`)
      err.exit = 2
      throw err
    }
  }
  let current = values
  for (const stage of filter.split('|').map((s) => s.trim())) {
    current = current.flatMap((value) => stageOf(stage, value))
  }
  return current
}

function stageOf(stage, value) {
  if (stage === '.' || stage === '') return [value]
  const select = /^select\(\s*(\.[\w.]*)\s*(==|!=)\s*"([^"]*)"\s*\)$/.exec(stage)
  if (select) {
    const hit = pick(value, select[1]) === select[3]
    return hit === (select[2] === '==') ? [value] : []
  }
  if (/^\.[\w.]+$/.test(stage)) return [pick(value, stage) ?? null]
  const err = new Error(
    `the rehearsal's jq knows paths (.data.request) and select(.tag == "final"), not: ${stage}`
  )
  err.exit = 3
  throw err
}

function pick(value, path) {
  let v = value
  for (const name of path.split('.').filter(Boolean)) {
    if (v === null || typeof v !== 'object') return undefined
    v = v[name]
  }
  return v
}

// ── reading a line ──────────────────────────────────────────────────────────
// → [{ op: null | ';' | '&&', pipeline: [{ words: [word], redirect: word | null }] }]
// A word is a list of parts: literal text, $NAME, or $(a command line).

function parse(line) {
  const lists = []
  let pipeline = [{ words: [], redirect: null }]
  let op = null
  let i = 0
  const n = line.length
  const current = () => pipeline[pipeline.length - 1]
  const closeList = (next) => {
    if (pipeline.some((c) => c.words.length > 0)) lists.push({ op, pipeline })
    pipeline = [{ words: [], redirect: null }]
    op = next
  }

  while (i < n) {
    const c = line[i]
    if (c === ' ' || c === '\t' || c === '\n') {
      i++
    } else if (c === '#') {
      break // a comment, as pasted from a guide
    } else if (c === '|') {
      if (current().words.length === 0) throw new Error("syntax error near unexpected token `|'")
      pipeline.push({ words: [], redirect: null })
      i++
    } else if (c === ';') {
      closeList(';')
      i++
    } else if (c === '&' && line[i + 1] === '&') {
      closeList('&&')
      i += 2
    } else if (c === '>') {
      i++
      const append = line[i] === '>'
      if (append) i++
      while (line[i] === ' ') i++
      const [word, next] = readWord(line, i)
      if (word.length === 0) throw new Error("syntax error near unexpected token `newline'")
      current().redirect = word
      current().append = append
      i = next
    } else {
      const [word, next] = readWord(line, i)
      current().words.push(word)
      i = next
    }
  }
  closeList(null)
  return lists
}

function readWord(line, start) {
  const parts = []
  let i = start
  const n = line.length
  const lit = (text) => {
    const last = parts[parts.length - 1]
    if (last && last.t === 'lit') last.v += text
    else parts.push({ t: 'lit', v: text })
  }
  // $NAME, ${NAME} or $(...) at i. → the index after it.
  const dollar = () => {
    if (line[i + 1] === '(') {
      let depth = 1
      let j = i + 2
      let quote = null
      for (; j < n && depth > 0; j++) {
        const ch = line[j]
        if (quote) {
          if (ch === quote) quote = null
        } else if (ch === "'" || ch === '"') quote = ch
        else if (ch === '(') depth++
        else if (ch === ')') depth--
      }
      if (depth > 0) throw new Error("unexpected EOF while looking for matching `)'")
      parts.push({ t: 'sub', v: line.slice(i + 2, j - 1) })
      return j
    }
    const braced = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}/.exec(line.slice(i))
    if (braced) {
      parts.push({ t: 'var', v: braced[1] })
      return i + braced[0].length
    }
    const plain = /^\$([A-Za-z_][A-Za-z0-9_]*)/.exec(line.slice(i))
    if (plain) {
      parts.push({ t: 'var', v: plain[1] })
      return i + plain[0].length
    }
    lit('$')
    return i + 1
  }

  while (i < n) {
    const c = line[i]
    if (c === ' ' || c === '\t' || c === '\n' || c === '|' || c === ';' || c === '>') break
    if (c === '&' && line[i + 1] === '&') break
    if (c === "'") {
      const end = line.indexOf("'", i + 1)
      if (end === -1) throw new Error("unexpected EOF while looking for matching `''")
      lit(line.slice(i + 1, end))
      i = end + 1
    } else if (c === '"') {
      i++
      lit('') // "" is still a word
      for (;;) {
        if (i >= n) throw new Error('unexpected EOF while looking for matching `"\'')
        const ch = line[i]
        if (ch === '"') {
          i++
          break
        }
        if (ch === '\\' && i + 1 < n && '"\\$`'.includes(line[i + 1])) {
          lit(line[i + 1])
          i += 2
        } else if (ch === '$') {
          i = dollar()
        } else {
          lit(ch)
          i++
        }
      }
    } else if (c === '\\' && i + 1 < n) {
      lit(line[i + 1])
      i += 2
    } else if (c === '$') {
      i = dollar()
    } else {
      lit(c)
      i++
    }
  }
  return [parts, i]
}

function noop() {}

module.exports = { Shell, Interrupted, BUILTINS, parse, jq, note }
