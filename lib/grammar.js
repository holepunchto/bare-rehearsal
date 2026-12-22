// A tool's paparam grammar as plain data, and back.
//
// A tool that builds its commands with their runners inline (hyperscion's
// lib/cli.js) has no definition to copy. But its command tree, once built,
// holds everything the grammar is: names, summaries, descriptions, arguments,
// flags, hints, what is hidden. `snapshot(root)` reads that into JSON (a
// script in the workshop does it against the real tool, at a pinned version);
// `build(json, paparam, { runner, bail })` makes the paparam tree again, with
// the rehearsal's runners. Help and usage errors then come from paparam
// working on the tool's own grammar.
//
// Build with the paparam version the tool locks: help layout and parsing
// differ between versions.
//
// It reads paparam's internals (_definedFlags, …), as of paparam 1.15 and
// 1.16. Test a rebuilt tree against the real tool's output.

// The flag paparam adds to every command.
const isAutoHelp = (f) => f.help === '--help|-h' && f.description === 'Show help'

function snapshot(c) {
  const flags = [...new Set(c._definedFlags.values())].filter((f) => !isAutoHelp(f))
  const node = {
    name: c.name,
    summary: c.summary || '',
    description: c.description || '',
    args: c._definedArgs.map((a) => ({
      help: a.help,
      description: a.description || '',
      ...(a.hintText ? { hint: a.hintText } : {}),
      ...(a.hidden ? { hidden: true } : {})
    })),
    flags: flags.map((f) => ({
      help: f.help,
      description: f.description || '',
      ...(f.hintText ? { hint: f.hintText } : {}),
      ...(f.hidden ? { hidden: true } : {}),
      ...(f.multi ? { multiple: true } : {}),
      ...(f.valueChoices ? { choices: f.valueChoices } : {}),
      ...(f.hasDefault ? { default: f.value } : {})
    })),
    commands: [...c._definedCommands.values()].map(snapshot)
  }
  if (c._definedRest) {
    const r = c._definedRest
    node.rest = { help: r.help, description: r.description || '' }
    if (r.hintText) node.rest.hint = r.hintText
  }
  if (c.hidden) node.hidden = true
  if (c.hintText) node.hint = c.hintText
  if (c.header) node.header = c.header
  if (c.footer) node.footer = c.footer
  if (!c._strictFlags || !c._strictArgs) {
    node.sloppy = { flags: !c._strictFlags, args: !c._strictArgs }
  }
  if (c._validators && c._validators.length) node.validators = c._validators.length
  return node
}

// → the root command. opts.runner(path, node) → a runner or null, where path
// is the command's words below the root ('' for the root, 'task split');
// opts.bail: the root's bail handler.
function build(node, paparam, opts = {}, path = '') {
  const { command, arg, flag, rest, summary, description, bail } = paparam
  const parts = [summary(node.summary), description(node.description)]
  for (const a of node.args) {
    const made = arg(a.help, a.description)
    if (a.hint) made.hint(a.hint)
    if (a.hidden) made.hidden = true
    parts.push(made)
  }
  if (node.rest) {
    const made = rest(node.rest.help, node.rest.description)
    if (node.rest.hint) made.hint(node.rest.hint)
    parts.push(made)
  }
  for (const f of node.flags) {
    // description already carries what .default() and .choices() add to it
    const made = flag(f.help, f.description)
    if (f.hint) made.hint(f.hint)
    if (f.hidden) made.hidden = true
    if (f.multiple) made.multi = true
    if (f.choices) made.valueChoices = f.choices
    if (Object.hasOwn(f, 'default')) {
      made.hasDefault = true
      made.value = f.default
    }
    parts.push(made)
  }
  for (const sub of node.commands) {
    parts.push(
      build(sub, paparam, { runner: opts.runner }, path ? path + ' ' + sub.name : sub.name)
    )
  }
  if (!path && opts.bail) parts.push(bail(opts.bail))
  const run = opts.runner ? opts.runner(path, node) : null
  if (run) parts.push(run)
  const c = command(node.name, ...parts)
  // Set as they were read: paparam's header() and footer() would unindent again.
  if (node.header) c.header = node.header
  if (node.footer) c.footer = node.footer
  if (node.hint) c.hint(node.hint)
  if (node.hidden) c.hide()
  if (node.sloppy) {
    c._strictFlags = !node.sloppy.flags
    c._strictArgs = !node.sloppy.args
  }
  return c
}

// Every command's path, depth first: ['', 'init', 'task', 'task split', …].
function paths(node, path = '') {
  const out = [path]
  for (const sub of node.commands) out.push(...paths(sub, path ? path + ' ' + sub.name : sub.name))
  return out
}

module.exports = { snapshot, build, paths }
