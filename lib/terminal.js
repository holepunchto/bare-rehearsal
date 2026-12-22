const fs = require('bare-fs')
const os = require('bare-os')
const { Program } = require('bare-tui')
const { App } = require('./app')
const { workshop: normalize } = require('./workshop')
const { copy } = require('./clipboard')

// Open a workshop on this terminal. Resolves with the App when the learner
// leaves. Throws if there is no terminal to draw on.
//
// opts: state, keep, fresh, speed (see App), program (bare-tui Program options)
async function run(spec, opts = {}) {
  const w = normalize(spec)
  let speed = opts.speed
  const env = require('bare-env')
  if (speed === undefined && env[w.speedVariable] !== undefined) {
    speed = Number(env[w.speedVariable])
  }
  const app = new App(w, { ...opts, speed })
  let program
  try {
    // the mouse reported: the wheel scrolls a terminal, a click picks one
    // (opts.program.mouse = false leaves the mouse to the terminal)
    program = new Program(app, { mouse: true, ...(opts.program || {}) })
  } catch {
    throw new Error(`${w.id} draws a screen, and this is not a terminal.`)
  }
  app.program = program
  if (!app.clipboard) app.clipboard = (text) => copy(text, { output: program.output })
  const watch = controlling() ? null : setInterval(remeasure, 1000)
  try {
    await program.run()
  } finally {
    clearInterval(watch)
  }
  return app
}

// Does this process have a controlling terminal? Opening /dev/tty is the test.
// Started through a wrapper that gives it a session of its own (npm through
// sfw, for one), it has none, and then the kernel never tells it the window
// was resized.
function controlling() {
  try {
    fs.closeSync(fs.openSync('/dev/tty', 'r'))
    return true
  } catch {
    return false
  }
}

// Have bare-tty read the window size again. It reports a resize only if the
// size changed, so this costs nothing when it did not.
function remeasure() {
  try {
    os.kill(os.pid(), 'SIGWINCH')
  } catch {}
}

module.exports = { run, controlling, remeasure }
