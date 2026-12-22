// Where the learner is: which step, which goals are met, which hints were
// shown, which slips were already pointed out.
//
// A workshop gives the course three things:
//
//   steps   [{ id, act, title, text: [paragraph], goals: [goal], fresh?, noHints? }]
//   facts   (world) → f: what the world looks like, derived, for goals to test
//   slips   (world) → [{ at, id, text }]: mistakes the real tool lets through
//
// A goal is { label, test(f) → bool, hint(f) → [nudge, command | null,
// terminal?] }. With several terminals, the third names the one the command
// is for; a command of 'ctrl+c' means press it there (stop what runs). The
// label may be a function of f. A goal once met stays met for that step
// ("latched"), so undoing something later does not untick it.
//
// A step with `fresh: true` starts in a world of its own (the drill). Its
// `noHints` is what `hint` says there.

class Course {
  constructor(workshop, state = {}) {
    this.workshop = workshop
    this.steps = workshop.steps
    this.facts = workshop.facts
    this.slipsOf = workshop.slips || (() => [])
    this.index = Math.min(state.index || 0, this.steps.length - 1)
    this.latched = state.latched || {} // step id → [true, …]
    this.hinted = state.hinted || {} // 'step:goal' → how many hints were shown
    this.told = state.told || [] // slips already pointed out
    this.finished = !!state.finished
  }

  get step() {
    return this.steps[this.index]
  }

  toJSON() {
    return {
      index: this.index,
      latched: this.latched,
      hinted: this.hinted,
      told: this.told,
      finished: this.finished
    }
  }

  // → [{ label, done }] for the step in hand, latching what is newly met.
  check(world) {
    const step = this.step
    const f = this.facts(world)
    const latch = this.latched[step.id] || (this.latched[step.id] = [])
    return step.goals.map((goal, i) => {
      let done = !!latch[i]
      if (!done) {
        try {
          done = !!goal.test(f)
        } catch {
          done = false
        }
        if (done) latch[i] = true
      }
      const label = typeof goal.label === 'function' ? goal.label(f) : goal.label
      return { label, done }
    })
  }

  done(world) {
    return this.check(world).every((g) => g.done)
  }

  // The next hint for the first goal not met: a nudge, then the command.
  // → { goal?, text, command?, more? }
  hint(world) {
    const step = this.step
    if (step.fresh) return { text: step.noHints || 'No hints in this one.' }
    const goals = this.check(world)
    const i = goals.findIndex((g) => !g.done)
    if (i === -1) {
      return { text: 'Every goal of this step is met. Press enter on an empty line to go on.' }
    }
    const goal = step.goals[i]
    if (!goal.hint) return { goal: goals[i].label, text: 'No hint for this one.' }
    const [nudge, command, terminal] = goal.hint(this.facts(world))
    const where = terminal ? { terminal } : {}
    const id = step.id + ':' + i
    const level = this.hinted[id] || 0
    this.hinted[id] = level + 1
    if (level === 0 || !command) {
      return { goal: goals[i].label, text: nudge, more: !!command, ...where }
    }
    return { goal: goals[i].label, text: nudge, command, ...where }
  }

  // Every slip so far.
  slips(world) {
    return this.slipsOf(world)
  }

  // Slips not yet pointed out.
  news(world) {
    const fresh = []
    for (const slip of this.slipsOf(world)) {
      const id = slip.id + '@' + slip.at
      if (this.told.includes(id)) continue
      this.told.push(id)
      fresh.push(slip)
    }
    return fresh
  }

  // Go on to the next step. → the step, or null at the end.
  next() {
    if (this.index >= this.steps.length - 1) {
      this.finished = true
      return null
    }
    this.index++
    // A step in a world of its own: slips are counted from its first event.
    if (this.step.fresh) this.told = []
    return this.step
  }

  // The step the drill word restarts: the first that starts fresh.
  get drill() {
    return this.steps.find((s) => s.fresh) || null
  }

  // Start a step over. → the step, or null if there is no such step.
  restart(id = this.drill && this.drill.id) {
    const index = this.steps.findIndex((s) => s.id === id)
    if (index === -1) return null
    this.index = index
    this.finished = false
    delete this.latched[id]
    this.told = []
    return this.step
  }
}

module.exports = { Course }
