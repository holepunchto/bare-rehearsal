#!/usr/bin/env bare
const path = require('bare-path')
const os = require('bare-os')
const { command, flag, arg, summary, description } = require('paparam')
const { run } = require('.')
const fs = require('bare-fs')
const { check, replay } = require('./testing')
const text = require('./lib/text')
const report = require('./lib/report')

const tty = require('bare-tty')
const env = require('bare-env')

// Colour for a person at a terminal; plain text into a file or a pipe, or
// with NO_COLOR set, so what is copied from it has no escape codes.
const plain = !tty.isTTY(1) || !!env.NO_COLOR
const print = (line = '') => console.log(plain ? text.strip(String(line)) : line)

const load = (file) => require(path.resolve(os.cwd(), file))
const read = (file) => JSON.parse(fs.readFileSync(path.resolve(os.cwd(), file), 'utf8'))

const checkCmd = command(
  'check',
  summary('Check a workshop without a person: lint, walk its hints, draw it at every size'),
  description(
    'Exits 0 when nothing is wrong. Each problem names the step and what went wrong.\nThis is the loop for building a workshop: change it, check it, until it passes.'
  ),
  arg('<workshop>', 'The workshop module (a .js file exporting the workshop object)'),
  flag('--log', 'Print every hinted command the walk ran, and what it printed'),
  async (cmd) => {
    const workshop = load(cmd.args.workshop)
    const result = await check(workshop)
    if (cmd.flags.log) {
      const print = (entries, label) => {
        for (const entry of entries) {
          const code = entry.code === null ? 'still running' : entry.code
          const where = entry.terminal ? entry.terminal + ' ' : ''
          print(text.dim(label(entry)) + where + '$ ' + entry.command + text.dim(`  → ${code}`))
          if (entry.out) print(entry.out.replace(/^/gm, '    '))
        }
      }
      print(result.log, (entry) => `[${entry.step}] `)
      if (result.drill) print(result.drill.log, (entry) => `[drill, as ${entry.step}] `)
      print()
    }
    const steps = result.log.length
    if (result.ok) {
      const how = result.finished
        ? 'walked to the end'
        : result.drill
          ? `walked to the drill, which doing it all again in a fresh world finishes`
          : `walked to ${result.reached}`
      print(`${text.tick} ${workshop.id}: ${steps} hinted commands, ${how}, fits every size`)
      return
    }
    print(`${text.cross} ${workshop.id}: ${result.problems.length} problem(s)`)
    for (const p of result.problems) print('  - ' + p)
    Bare.exitCode = 1
  }
)

const startCmd = command(
  'start',
  summary('Open a workshop in this terminal'),
  arg('<workshop>', 'The workshop module'),
  flag(
    '--fresh',
    'Start from the beginning: drops the saved rehearsal and its journal (`report` first to keep it)'
  ),
  flag('--state <file>', 'Keep the rehearsal in this file instead of ~/.<id>/state.json'),
  flag('--no-save', 'Keep nothing between runs'),
  async (cmd) => {
    try {
      await run(load(cmd.args.workshop), {
        fresh: !!cmd.flags.fresh,
        state: cmd.flags.state,
        keep: cmd.flags.save !== false
      })
    } catch (err) {
      console.error(err.message)
      Bare.exitCode = 1
    }
  }
)

const digestCmd = command(
  'digest',
  summary("Read a learner's report: versions, each step, where they got stuck, their notes"),
  description(
    'Markdown, for a person or for Claude (the evaluate-report skill starts here).\nStuck points are found by rules: refusals in a row, long pauses, a command repeated, a hint asked twice, every note.'
  ),
  arg('<report>', 'The report file a learner sent (from `report` in a rehearsal)'),
  (cmd) => {
    guarded(() => print(report.digest(read(cmd.args.report))))
  }
)

const replayCmd = command(
  'replay',
  summary("Play a learner's session again on the workshop as it is here, and say what differs"),
  description(
    'Every command, answer, editor save, ctrl+c and step of the report, in order, through resets, drills and resumes.\nExits 0 when the workshop does what the learner saw. After a fix, the differences are the fix reaching their path.'
  ),
  arg('<report>', 'The report file'),
  arg('<workshop>', 'The workshop module, from the checkout to compare with'),
  flag('--json', 'The whole result as JSON'),
  async (cmd) => {
    const rep = read(cmd.args.report)
    const workshop = load(cmd.args.workshop)
    const result = await replay(rep, workshop)
    if (cmd.flags.json) {
      const { journal, screen, ...rest } = result
      print(JSON.stringify(rest, null, 2))
    } else {
      const then = rep.about || {}
      const now = report.about(workshop)
      const was = (a) =>
        (a.commit ? a.commit.slice(0, 12) : 'no commit') +
        ' · ' +
        (a.fingerprint || 'no fingerprint')
      for (const p of result.problems) print(text.yellow('! ') + p)
      const other = then.workshop && then.workshop.id !== workshop.id // said in problems
      if (!other && then.fingerprint !== now.fingerprint) {
        print(text.yellow('The workshop has changed since the report.'))
        print(text.dim('  report: ' + was(then)))
        print(text.dim('  here:   ' + was(now)))
      }
      if (!result.trace.same) {
        print(`It went differently, at event ${result.trace.at}:`)
        print('  the learner:')
        for (const line of result.trace.expected) print('    ' + line)
        print('  here:')
        for (const line of result.trace.got) print('    ' + line)
      }
      for (const o of result.outputs) {
        print(`${o.term ? '[' + o.term + '] ' : ''}$ ${o.line}: prints something else`)
        for (const line of o.expected) print(text.red('  - ' + line))
        for (const line of o.got) print(text.green('  + ' + line))
      }
      const commands = rep.journal.filter((e) => e.type === 'command' && !e.word).length
      const words = rep.journal.filter((e) => e.type === 'command' && e.word).length
      print(
        result.same
          ? `${text.tick} the same: ${commands} commands, each as the learner saw it` +
              text.dim(` (and ${words} rehearsal words, such as hint, replayed but not compared)`)
          : `${text.cross} not the same`
      )
    }
    if (!result.same) Bare.exitCode = 1
  }
)

function guarded(fn) {
  try {
    fn()
  } catch (err) {
    console.error(err.message)
    Bare.exitCode = 1
  }
}

const aboutCmd = command(
  'about',
  summary(
    'What a report would say this workshop is: its commit, the fingerprint of its files, the versions'
  ),
  description(
    'A report made on these files has the same fingerprint. Run it in a checkout of each commit to find the one a report was made on.'
  ),
  arg('<workshop>', 'The workshop module'),
  (cmd) => {
    guarded(() => print(JSON.stringify(report.about(load(cmd.args.workshop)), null, 2)))
  }
)

const cmd = command(
  'bare-rehearsal',
  summary('Build and check terminal rehearsals'),
  checkCmd,
  startCmd,
  digestCmd,
  replayCmd,
  aboutCmd,
  () => print(cmd.overview())
)

cmd.parse(Bare.argv.slice(2))
