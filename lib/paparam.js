const { evaluateArgv, catalogOf } = require('bare-tui-paparam')
const { Interrupted } = require('./shell')
const t = require('./text')

// A shell program made from a paparam command definition.
//
// The tool's own definition decides what is a valid command line, so its
// arguments, flags, help and usage errors are the real ones. The runners it is
// given are the workshop's: they fake what the real command would do.
//
//   const pear = cli(({ world, io, print, exit }) => definePear({ runners: … }), {
//     kinds: { args: { link: 'link' }, flags: { path: 'dir' }, rest: 'response' }
//   })
//
// `define(ctx)` → the root paparam command. It is called once per command line,
// with:
//   ctx.world, ctx.shell, ctx.io   where the runners act and print
//   ctx.print(text, success)       a line; success true/false marks it ✔/✖
//   ctx.exit(code)                 the exit code the line ends with
//
// `kinds` says what tab offers for each argument (by paparam's camelCase
// name), flag value (by flag name) and rest; the workshop's `values(world,
// kind)` turns a kind into items. Two kinds are built in: 'file' (the world's
// files) and 'command' (this program's subcommands).

const QUIET = {
  out() {},
  err() {},
  exit() {},
  password: () => Promise.resolve(''),
  ask: () => Promise.resolve(''),
  sleep: () => Promise.resolve(),
  untilInterrupt: () => Promise.resolve(),
  enter: () => Promise.resolve(),
  tty: false,
  stdin: null
}

function cli(define, opts = {}) {
  const kinds = { args: {}, flags: {}, rest: null, ...(opts.kinds || {}) }
  let catalog = null

  function build(shell, io) {
    let code = 0
    const status = { printed: false }
    io.exit = (c) => (code = c)
    const root = define({
      world: shell.world,
      shell,
      io,
      exit: (c) => (code = c),
      print: (text, success) => {
        status.printed = true
        const mark = success === false ? t.cross + ' ' : success === true ? t.tick + ' ' : ''
        io.out(mark + text)
      }
    })
    return { root, status, code: () => code }
  }

  async function program(argv, io, shell) {
    const { root, status, code } = build(shell, io)
    const { result } = await evaluateArgv(root, argv)
    if (!result) {
      // bare-tui-paparam 0.2.0 reports a bail in a nested subcommand as a
      // help request. A bail prints (through the definition's bail handler);
      // help does not. So: something printed means a usage error.
      if (status.printed) return code() || 1
      // Help was asked for: print the help of the command it was asked of.
      // (paparam gives a subcommand its parent's header when it is added, so
      // a tool's direct subcommands show the header and deeper ones do not.
      // That is what the real tool prints too; leave it.)
      let node = root
      for (const arg of argv) {
        const sub = arg.startsWith('-') ? null : node._definedCommands.get(arg)
        if (!sub) break
        node = sub
      }
      io.out(node.help())
      return 0
    }
    try {
      await result._runner({
        args: result.args,
        flags: result.flags,
        positionals: result.positionals,
        rest: result.rest,
        indices: result.indices,
        argv,
        command: result
      })
    } catch (err) {
      if (err instanceof Interrupted) throw err
      // What paparam does with a runner that throws: the bail handler words
      // it. (A real tool may print the whole stack; the first line is enough.)
      const reason = String(err.stack || err.message).split('\n')[0]
      result.bail({ command: result, reason, flag: null, arg: null, err })
      return code() || 1
    }
    return code()
  }

  program.build = build
  program.kinds = kinds

  // The definition as data (bare-tui-paparam's catalogOf). It does not change,
  // so it is read once.
  program.catalog = (shell) => {
    if (!catalog) catalog = catalogOf(build(shell, { ...QUIET }).root)
    return catalog
  }

  program.complete = (tokens, prefix, ctx) => {
    const top = program.catalog(ctx.shell)
    const values = (kind) => {
      if (kind === 'file') return ctx.shell.files(ctx.world, ctx.shell)
      if (kind === 'command') {
        return top.subcommands.map((c) => ({ value: c.name, note: c.summary }))
      }
      return ctx.shell.values(ctx.world, kind, ctx.shell)
    }
    let node = top
    let positional = 0
    let awaiting = null // a flag that takes a value, just before the cursor
    for (const token of tokens) {
      if (awaiting) {
        awaiting = null // this word is that flag's value
        continue
      }
      if (token.startsWith('-')) {
        const name = token.replace(/^--?/, '').split('=')[0]
        const flag = node.flags.find((f) => f.aliases.includes(name))
        if (flag && !flag.boolean && !token.includes('=')) awaiting = flag
        continue
      }
      const sub = positional === 0 ? node.subcommands.find((c) => c.name === token) : null
      if (sub) node = sub
      else positional++
    }

    if (awaiting) {
      const kind = kinds.flags[awaiting.name]
      if (kind) return values(kind)
      return (awaiting.choices || []).map((value) => ({ value }))
    }

    if (prefix.startsWith('-')) {
      return node.flags.map((f) => ({
        value:
          '--' + (f.inverse ? 'no-' : '') + (f.aliases.find((a) => a.length > 1) || f.aliases[0]),
        note: f.description
      }))
    }

    const subs =
      positional === 0 ? node.subcommands.map((c) => ({ value: c.name, note: c.summary })) : []
    if (node.subcommands.length > 0 && node.args.length === 0) return subs

    const arg = node.args[positional]
    const kind = arg ? kinds.args[arg.name] : node.rest ? kinds.rest : null
    const found = kind ? values(kind).filter((item) => !tokens.includes(item.value)) : []
    return [...subs, ...found]
  }

  return program
}

// A runners table that has a runner for every name: the table's own, and
// `fallback(name)` for the rest. A copied definition asks for every command
// the tool has, and a workshop simulates a few of them.
//
//   define({ commands: withFallback({ touch, stage }, (name) => notSimulated) })
function withFallback(table, fallback) {
  return new Proxy(table, {
    get: (target, name) =>
      typeof name !== 'string' || Object.hasOwn(target, name) ? target[name] : fallback(name)
  })
}

module.exports = { cli, withFallback }
