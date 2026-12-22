const { command, flag, arg, summary, description, bail } = require('paparam')

// The command line of `jot`, a made-up notebook tool, as paparam definitions.
//
// In a real workshop this file is the tool's own definition: copied from its
// source (keep its licence and say what was changed, at the top), or, better,
// required from the package the tool publishes it in. Only the runners are
// the workshop's. Keep names, arguments, flags, summaries and help exactly as
// the tool has them: that is what the learner is practising.
//
// define({ commands, print, exit }) → the root command
//   commands   { init, add, share, list }: runners (see workshop.js)
//   print      (text, success) → a line, marked ✔ or ✖ when success is given
//   exit       (code) → the exit code

module.exports = function define({ commands, print, exit }) {
  const init = command(
    'init',
    summary('Start a notebook in this folder'),
    arg('[name]', 'What to call it (default: the folder name)'),
    commands.init
  )

  const add = command(
    'add',
    summary('Add a note'),
    arg('<text>', 'The note, in quotes if it has spaces'),
    flag('--tag|-t <tag>', 'Tag the note'),
    commands.add
  )

  const share = command(
    'share',
    summary('Print a link others can open the notebook with'),
    description`
      Anyone with the link can open the notebook. By default they can also
      write to it; --read-only gives a link that can only read.
    `,
    flag('--read-only|-r', 'A link that can read, not write'),
    flag('--json', 'Newline delimited JSON output'),
    commands.share
  )

  const list = command('list', summary('List the notes'), commands.list)

  const root = command(
    'jot',
    summary('Notes that travel'),
    init,
    add,
    share,
    list,
    // The tool's way of reporting a usage error. In a real tool, copy its bail
    // handler: its wording is part of what is being rehearsed.
    bail((b) => {
      const reasons = {
        UNKNOWN_FLAG: () => 'Unknown flag: --' + b.flag.name,
        UNKNOWN_ARG: () => `Unexpected argument '${b.arg.value}'`,
        MISSING_ARG: () => 'Missing argument: ' + b.arg.value
      }
      const reason = reasons[b.reason] ? reasons[b.reason]() : b.err ? b.err.message : b.reason
      print(reason, false)
      exit(1)
      if (!b.err) print('\n' + b.command.usage())
    }),
    () => print(root.overview())
  )
  return root
}
