#!/usr/bin/env bare
const path = require('bare-path')
const os = require('bare-os')
const { command, flag, arg, summary, description } = require('paparam')
const { run } = require('.')
const { check } = require('./testing')
const text = require('./lib/text')

const load = (file) => require(path.resolve(os.cwd(), file))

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
          console.log(
            text.dim(label(entry)) + where + '$ ' + entry.command + text.dim(`  → ${code}`)
          )
          if (entry.out) console.log(entry.out.replace(/^/gm, '    '))
        }
      }
      print(result.log, (entry) => `[${entry.step}] `)
      if (result.drill) print(result.drill.log, (entry) => `[drill, as ${entry.step}] `)
      console.log()
    }
    const steps = result.log.length
    if (result.ok) {
      const how = result.finished
        ? 'walked to the end'
        : result.drill
          ? `walked to the drill, which doing it all again in a fresh world finishes`
          : `walked to ${result.reached}`
      console.log(`${text.tick} ${workshop.id}: ${steps} hinted commands, ${how}, fits every size`)
      return
    }
    console.log(`${text.cross} ${workshop.id}: ${result.problems.length} problem(s)`)
    for (const p of result.problems) console.log('  - ' + p)
    Bare.exitCode = 1
  }
)

const startCmd = command(
  'start',
  summary('Open a workshop in this terminal'),
  arg('<workshop>', 'The workshop module'),
  flag('--fresh', 'Start from the beginning, dropping any saved rehearsal'),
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

const cmd = command(
  'bare-rehearsal',
  summary('Build and check terminal rehearsals'),
  checkCmd,
  startCmd,
  () => console.log(cmd.overview())
)

cmd.parse(Bare.argv.slice(2))
