const { short } = require('./text')

// Tab completion.
//
// Keys, links and ids are long strings nobody types. For real you would copy
// and paste them; here tab offers the ones that exist, of the kind that fits
// the place, each with a note saying what it is.
//
// complete(line, cursor, { shell, world, words }) → { start, end, prefix, items: [{ value, note, open }] }
// `start`..`end` is the stretch of the line an item replaces. An item with
// `open: true` is not finished by a space (e.g. `upgrade=`).
//
// What is offered comes from the shell: its programs' `.complete`, its
// `values(world, kind)`, its `files(world)`, and its `fallback` kinds.

const BREAK = ' \t"\'(=>|;'

function complete(line, cursor, { shell, world = shell.world, words = [] }) {
  let start = cursor
  while (start > 0 && !BREAK.includes(line[start - 1])) start--
  const prefix = line.slice(start, cursor)
  let end = cursor
  while (end < line.length && !BREAK.includes(line[end])) end++

  // The simple command the cursor is in, as plain words.
  let from = 0
  for (const mark of ['|', ';', '&&', '$(']) {
    const at = line.lastIndexOf(mark, start - 1)
    if (at !== -1 && at + mark.length > from) from = at + mark.length
  }
  const before = line
    .slice(from, start)
    .split(/[\s"']+/)
    .filter(Boolean)
  const joined = start > 0 && line[start - 1] === '=' // field=<here>

  const ctx = { shell, world, joined, values: (kind) => shell.values(world, kind, shell) }
  let items
  if (prefix.startsWith('$')) {
    items = Object.keys(shell.env).map((name) => ({
      value: '$' + name,
      note: short(String(shell.env[name]), 22, 6)
    }))
  } else if (before.length === 0 && !joined) {
    items = [
      ...shell.commands.map((value) => ({ value })),
      ...words.map((value) => ({ value, note: 'a word of the rehearsal, not a command' }))
    ]
  } else {
    const program = Object.hasOwn(shell.programs, before[0]) ? shell.programs[before[0]] : null
    if (program && program.complete) items = program.complete(before.slice(1), prefix, ctx)
    else items = shell.fallback.flatMap((kind) => ctx.values(kind))
  }

  const seen = new Set()
  items = (items || []).filter((item) => {
    if (!item.value.startsWith(prefix) || seen.has(item.value)) return false
    seen.add(item.value)
    return true
  })
  return { start, end, prefix, items }
}

module.exports = { complete }
