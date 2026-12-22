const { Shell, Interrupted, BUILTINS, parse, jq, note } = require('./lib/shell')
const { Course } = require('./lib/course')
const { App } = require('./lib/app')
const { complete } = require('./lib/complete')
const { cli, withFallback } = require('./lib/paparam')
const grammar = require('./lib/grammar')
const clipboard = require('./lib/clipboard')
const { store } = require('./lib/store')
const { run, controlling, remeasure } = require('./lib/terminal')
const { workshop, lint, shellOptions } = require('./lib/workshop')
const text = require('./lib/text')
const fake = require('./lib/fake')
const report = require('./lib/report')
const { Journal } = require('./lib/journal')

// The classes, with the workshop already in them:
//
//   const { Shell, Course, App, run } = bind(require('./workshop'))
//   new Shell(world, { speed: 0 })   new Course(savedState)   new App({ keep: false })
function bind(spec) {
  const w = workshop(spec)
  class BoundShell extends Shell {
    constructor(world, opts = {}) {
      super(world, { ...shellOptions(w), ...opts })
    }
  }
  class BoundCourse extends Course {
    constructor(state) {
      super(w, state)
    }
  }
  class BoundApp extends App {
    constructor(opts) {
      super(w, opts)
    }
  }
  return {
    workshop: w,
    Shell: BoundShell,
    Course: BoundCourse,
    App: BoundApp,
    run: (opts) => run(w, opts),
    store: store(w.id, w.stateVersion),
    complete
  }
}

module.exports = {
  bind,
  workshop,
  lint,
  run,
  App,
  Shell,
  Course,
  Interrupted,
  BUILTINS,
  cli,
  withFallback,
  grammar,
  clipboard,
  complete,
  store,
  parse,
  jq,
  note,
  text,
  fake,
  report,
  Journal,
  controlling,
  remeasure
}
