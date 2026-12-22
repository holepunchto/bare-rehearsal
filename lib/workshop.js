// A workshop is a plain object. This file is its contract: what each field
// is, what is required, and the checks `lint` runs on it.
//
//   id           'multisig-rehearsal'. Names the state folder (~/.<id>) and
//                the speed variable (MULTISIG_REHEARSAL_SPEED). Required.
//   title        'multisig rehearsal': the header. Required.
//   claim        the header's second phrase. Default: 'simulated: nothing
//                here touches the network'.
//   tool         the tool being rehearsed, as it appears in "pear said
//                nothing, but…". Default 'the tool'.
//   toolVersion  the version of the tool the rehearsal copies ('3.8.1'):
//                in every report, so a report is read against that tool.
//   source       { dir, package }: the workshop's package folder (its .git,
//                if a checkout) and its package.json. A report says which
//                commit and which files it was made on (lib/report.js).
//   reportTo     where learners send a report ('an issue at github.com/…'),
//                said when `report` writes one. Default: the workshop's authors.
//   shareState   (state) → state: the world's state as it may go in a report,
//                with anything derived from a secret (a password's digest)
//                taken out. A report whose journal began on a rehearsal
//                already under way starts from it. Without it, that report
//                has no world, and replay says it cannot start where it began.
//   normalize    (line) → line: output that differs every run (keys made at
//                random, times) made the same, for `replay`. Long keys are
//                masked already.
//   prompt       'pear-pal $ ', or (shell) → prompt. cwd: where it starts.
//   home         what `~` stands for. Default '/home/you'.
//   terminals    [{ id, title, machine, cwd, prompt, weight }]: more than one
//                terminal on one world (two machines, or a server running in
//                one while you type in another). Each has its own folder,
//                history and running command; ctrl+t switches. Terminals of
//                one machine stack in a column; machines sit side by side.
//                Fields left out come from the workshop (cwd, prompt). A
//                runner sees which one it runs in: shell.id, shell.machine,
//                shell.cwd. Default: one terminal.
//                Nothing runs across a restart: a world that records "a
//                server is up" must clear that in createWorld(state).
//   welcome      [line] or (text) → [line]: printed on a first run.
//
//   createWorld  (state?) → world. Required. With no state, a new world.
//                A world has `state` (plain JSON: it is saved as is),
//                readFile(name, shell) → text | null, writeFile(name, text,
//                { redirect, shell }), listFiles(shell) → [name] (folders end
//                in /), and optionally removeFile(name, shell) → removed?,
//                listDir(dir, shell) → [name] | null, and isDir(path, shell)
//                (then `cd` moves; without it, there is one folder). `shell`
//                says which terminal asks, and its cwd.
//   freshWorld   (n) → world for the nth drill. Default createWorld().
//   facts        (world) → f. Required. Everything a goal tests, derived.
//   steps        [step]. Required. See lib/course.js.
//   slips        (world) → [{ at, id, text }]: what the tool let through
//                that it should not have. `at` orders them (an event index).
//
//   programs     { name: program }: the tool, and any other command it needs.
//                Required. Built-ins: cat ls rm echo pwd cd clear export jq,
//                and editors. See lib/shell.js for a program's shape, and
//                lib/paparam.js for one made from a paparam definition.
//   commands     first words tab offers. Default: programs not hidden.
//   knows        one line: what this terminal knows.
//   env          (world) → { NAME: value }: variables a world starts with.
//   values       (world, kind, shell) → [{ value, note }]: what tab offers for a kind.
//   files        (world, shell) → [{ value }]: what tab offers for a file.
//   fallback     [kind]: what tab offers after a command with no completer.
//   editors      { file: { open(world) → form, save(world, value), auto(world) }
//                | 'note' }. A form has update(keyMsg) → 'save' | 'cancel' |
//                null, view(width, height) → [row], value(). auto(world) is
//                the value a headless walk saves (check needs it if a hint
//                opens the editor). A string is said instead of editing (how
//                that file is changed here).
//
//   side         { word, help, rows(world, width, wide) → [row], show(world) }:
//                a panel beside the step on wide screens, and a word that
//                prints it wide. Optional.
//   help         [line]: added under "This terminal knows" in `help`.
//   drillHelp    what `help` says the drill is.
//   finish       { headline, after: [line] }: the end of the course.
//   stateVersion the saved-state format; bump it when state changes shape.

const DEFAULTS = {
  claim: 'simulated: nothing here touches the network',
  tool: 'the tool',
  prompt: '$ ',
  cwd: '/home/you/project',
  home: '/home/you',
  welcome: [],
  slips: () => [],
  env: () => ({}),
  values: () => [],
  fallback: [],
  editors: {},
  help: [],
  drillHelp: 'the whole course again from nothing, without hints',
  finish: { headline: 'That is the whole course, from memory.', after: [] },
  stateVersion: 1
}

// → [problem]: everything wrong with a workshop that can be seen without
// running it. Each problem is a sentence naming the field.
function lint(spec) {
  const problems = []
  const need = (ok, text) => {
    if (!ok) problems.push(text)
  }
  if (!spec || typeof spec !== 'object') return ['a workshop is an object']

  need(typeof spec.id === 'string' && /^[a-z][a-z0-9-]*$/.test(spec.id), 'id: kebab-case string')
  need(typeof spec.title === 'string' && spec.title.length > 0, 'title: a string')
  need(typeof spec.createWorld === 'function', 'createWorld: (state?) → world')
  need(typeof spec.facts === 'function', 'facts: (world) → facts')
  need(
    spec.source === undefined ||
      (spec.source &&
        typeof spec.source.dir === 'string' &&
        typeof spec.source.package === 'object'),
    'source: { dir, package }: the folder and its package.json'
  )
  need(
    spec.toolVersion === undefined || typeof spec.toolVersion === 'string',
    'toolVersion: a string'
  )
  need(
    spec.shareState === undefined || typeof spec.shareState === 'function',
    'shareState: (state) → state'
  )
  need(
    spec.normalize === undefined || typeof spec.normalize === 'function',
    'normalize: (line) → line'
  )
  need(spec.slips === undefined || typeof spec.slips === 'function', 'slips: (world) → [slip]')
  need(
    spec.programs && typeof spec.programs === 'object' && Object.keys(spec.programs).length > 0,
    'programs: at least one, the tool being rehearsed'
  )
  for (const [name, program] of Object.entries(spec.programs || {})) {
    need(typeof program === 'function', `programs.${name}: a function (args, io, shell)`)
  }
  for (const [file, how] of Object.entries(spec.editors || {})) {
    need(
      typeof how === 'string' ||
        (how && typeof how.open === 'function' && typeof how.save === 'function'),
      `editors['${file}']: { open(world), save(world, value) } or a note`
    )
  }
  if (spec.terminals !== undefined) {
    const list = spec.terminals
    need(Array.isArray(list) && list.length > 0, 'terminals: a non-empty array')
    const seen = new Set()
    for (const [i, term] of (Array.isArray(list) ? list : []).entries()) {
      need(
        term && typeof term.id === 'string' && /^[a-z][a-z0-9-]*$/.test(term.id),
        `terminals[${i}].id: kebab-case string`
      )
      need(term && !seen.has(term.id), `terminals[${i}].id: used twice`)
      if (term) seen.add(term.id)
    }
  }
  if (spec.side !== undefined) {
    need(
      spec.side && typeof spec.side.rows === 'function' && typeof spec.side.word === 'string',
      'side: { word, help, rows(world, width, wide) }'
    )
  }

  const steps = spec.steps
  if (!Array.isArray(steps) || steps.length === 0) {
    problems.push('steps: a non-empty array')
    return problems
  }
  const ids = new Set()
  steps.forEach((step, i) => {
    const at = `steps[${i}]` + (step && step.id ? ` (${step.id})` : '')
    if (!step || typeof step !== 'object') return problems.push(`${at}: an object`)
    need(typeof step.id === 'string' && step.id.length > 0, `${at}.id: a string`)
    need(!ids.has(step.id), `${at}.id: used twice`)
    ids.add(step.id)
    need(typeof step.title === 'string', `${at}.title: a string`)
    need(
      Array.isArray(step.text) && step.text.every((p) => typeof p === 'string'),
      `${at}.text: an array of paragraphs`
    )
    need(Array.isArray(step.goals) && step.goals.length > 0, `${at}.goals: at least one`)
    for (const [j, goal] of (step.goals || []).entries()) {
      const g = `${at}.goals[${j}]`
      need(
        goal && (typeof goal.label === 'string' || typeof goal.label === 'function'),
        `${g}.label: a string or (f) → string`
      )
      need(goal && typeof goal.test === 'function', `${g}.test: (f) → bool`)
      need(
        step.fresh || (goal && typeof goal.hint === 'function'),
        `${g}.hint: (f) → [nudge, command]; only a fresh step goes without`
      )
    }
  })

  if (problems.length === 0) {
    try {
      const world = spec.createWorld()
      need(world && typeof world === 'object', 'createWorld(): a world')
      need(world && world.state !== undefined, 'createWorld(): a world with .state')
      for (const m of ['readFile', 'writeFile', 'listFiles']) {
        need(world && typeof world[m] === 'function', `world.${m}: a function`)
      }
      try {
        JSON.parse(JSON.stringify(world.state))
      } catch {
        problems.push('world.state: plain JSON (it is saved as is)')
      }
      spec.facts(world)
    } catch (err) {
      problems.push('a new world: ' + err.message)
    }
  }
  return problems
}

// The workshop with its defaults filled in. Throws, listing every problem,
// if lint finds any.
function workshop(spec) {
  if (spec && spec[NORMAL]) return spec
  const problems = lint(spec)
  if (problems.length) {
    throw new Error('Not a workshop:\n  ' + problems.join('\n  '))
  }
  const w = { ...DEFAULTS, ...spec }
  w.finish = { ...DEFAULTS.finish, ...(spec.finish || {}) }
  if (!w.freshWorld) w.freshWorld = () => spec.createWorld()
  w.terminals = (spec.terminals || [{ id: 'main', title: 'terminal' }]).map((term) => ({
    title: term.id,
    machine: null,
    weight: 1,
    ...term,
    cwd: term.cwd || w.cwd,
    prompt: term.prompt || w.prompt
  }))
  w.speedVariable = w.id.toUpperCase().replace(/-/g, '_') + '_SPEED'
  w[NORMAL] = true
  return w
}

const NORMAL = Symbol('workshop')

// What a Shell is given, from the workshop (and the terminal, if several).
function shellOptions(w, term = w.terminals ? w.terminals[0] : null) {
  const editable = {}
  for (const [file, how] of Object.entries(w.editors)) {
    editable[file] = typeof how === 'string' ? how : true
  }
  return {
    programs: w.programs,
    prompt: term ? term.prompt : w.prompt,
    cwd: term ? term.cwd : w.cwd,
    home: w.home,
    id: term ? term.id : 'main',
    title: term ? term.title : 'terminal',
    machine: term ? term.machine : null,
    knows: w.knows,
    commands: w.commands,
    env: w.env,
    editable,
    values: w.values,
    files: w.files,
    fallback: w.fallback
  }
}

module.exports = { workshop, lint, shellOptions, DEFAULTS }
