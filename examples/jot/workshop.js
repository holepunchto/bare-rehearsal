// A whole workshop, as small as one can be: the template to copy.
//
// It rehearses `jot`, a made-up notebook tool, in three steps and a drill:
// start a notebook, add notes, share it read-only. The order matters (no notes
// before there is a notebook; share what has something in it; share read-only)
// and that order is what a rehearsal teaches.
//
// To make another workshop, copy this folder, change `require('../..')` to
// `require('bare-rehearsal')`, and replace each part. Then
// `bare-rehearsal check workshop.js` until it passes. See CLAUDE.md and
// docs/authoring.md.

const { cli, fake } = require('../..')
const define = require('./cli')

// ── the world ───────────────────────────────────────────────────────────────
// Everything that exists, as plain JSON in `state` (it is saved as is), and
// the methods that change it. Each change records an event: goals and slips
// are worked out from state and events, never from what was typed.

class World {
  constructor(state = World.fresh()) {
    this.state = state
  }

  static fresh({ seed = 'jot' } = {}) {
    return { seed, n: 0, notebook: null, files: {}, events: [] }
  }

  event(type, data = {}) {
    this.state.events.push({ type, ...data })
  }

  events(type) {
    return type ? this.state.events.filter((e) => e.type === type) : this.state.events
  }

  init(name) {
    if (this.state.notebook) throw new Error('There is a notebook here already.')
    this.state.notebook = { name, notes: [] }
    this.event('init', { name })
  }

  add(text, tag) {
    if (!this.state.notebook) throw new Error('No notebook here. Start one with: jot init')
    this.state.notebook.notes.push({ text, tag: tag || null })
    this.event('add', { n: this.state.notebook.notes.length })
  }

  share(readOnly) {
    if (!this.state.notebook) throw new Error('No notebook here. Start one with: jot init')
    // Made-up, but the same every time for the same world: tests and saved
    // rehearsals depend on that.
    const link = 'jot://' + fake.key(this.state.seed + '/' + this.state.n++)
    this.event('share', { link, readOnly, notes: this.state.notebook.notes.length })
    return link
  }

  // The files the built-in cat, ls, rm and `> file` work on.
  readFile(name) {
    return Object.hasOwn(this.state.files, name) ? this.state.files[name] : null
  }

  writeFile(name, text) {
    this.state.files[name] = text
  }

  removeFile(name) {
    if (!Object.hasOwn(this.state.files, name)) return false
    delete this.state.files[name]
    return true
  }

  listFiles() {
    return Object.keys(this.state.files).sort()
  }
}

// ── the runners ─────────────────────────────────────────────────────────────
// What each command does here: change the world, print what the real tool
// prints. A thrown error is worded by the tool's bail handler, as a real
// runner's would be.

function runners(world, io, print) {
  return {
    init(cmd) {
      const name = cmd.args.name || 'notes'
      world.init(name)
      print(`Started notebook "${name}"`, true)
    },
    add(cmd) {
      world.add(cmd.args.text, cmd.flags.tag)
      print(`Added note ${world.state.notebook.notes.length}`, true)
    },
    share(cmd) {
      const link = world.share(!!cmd.flags.readOnly)
      if (cmd.flags.json) {
        io.out(JSON.stringify({ cmd: 'share', tag: 'final', data: { link } }))
        return
      }
      print(link)
      print(cmd.flags.readOnly ? 'Read-only.' : 'Anyone with this link can write.')
    },
    list() {
      const notebook = world.state.notebook
      if (!notebook) throw new Error('No notebook here. Start one with: jot init')
      if (notebook.notes.length === 0) return print('(no notes)')
      notebook.notes.forEach((n, i) => print(`${i + 1}. ${n.text}` + (n.tag ? ` #${n.tag}` : '')))
    }
  }
}

const jot = cli(({ world, io, print, exit }) =>
  define({ commands: runners(world, io, print), print, exit })
)

// ── facts ───────────────────────────────────────────────────────────────────
// What the world looks like, in the words goals and hints need.

function facts(world) {
  const notebook = world.state.notebook
  const shares = world.events('share')
  return {
    world,
    notebook,
    notes: notebook ? notebook.notes.length : 0,
    shared: shares.length > 0,
    readOnly: shares.filter((s) => s.readOnly && s.notes > 0)
  }
}

// ── the course ──────────────────────────────────────────────────────────────
// A goal tests the world (through facts), and its hint gives a nudge first and
// the exact command second. Hint commands must work when run: `check` runs
// them.

const steps = [
  {
    id: 'init',
    act: 'Basics',
    title: 'A notebook',
    text: ['jot keeps notes in a notebook, one to a folder. There is none here yet: start one.'],
    goals: [
      {
        label: 'there is a notebook in this folder',
        test: (f) => !!f.notebook,
        hint: () => [
          'jot has a command that starts a notebook. `jot` alone lists them.',
          'jot init'
        ]
      }
    ]
  },
  {
    id: 'add',
    act: 'Basics',
    title: 'Something in it',
    text: ['Add two notes. A note with spaces goes in quotes.'],
    goals: [
      {
        label: (f) => `two notes (${Math.min(f.notes, 2)} of 2)`,
        test: (f) => f.notes >= 2,
        hint: () => ['`jot add` takes the note as its argument.', 'jot add "buy pears"']
      }
    ]
  },
  {
    id: 'share',
    act: 'Sharing',
    title: 'A link that can only read',
    text: [
      'A link to the notebook lets someone else open it. By default it also lets them write: ask for one that can only read.'
    ],
    goals: [
      {
        label: 'a read-only link to a notebook with notes in it',
        test: (f) => f.readOnly.length > 0,
        hint: () => [
          '`jot share --help` shows how to ask for a link that cannot write.',
          'jot share --read-only'
        ]
      }
    ]
  },
  {
    id: 'drill',
    act: 'From memory',
    title: 'All of it, from nothing',
    fresh: true,
    noHints: 'No hints in this one. `jot --help` and what jot says are the way through.',
    text: ['A new folder. A notebook, two notes, a read-only link: from memory.'],
    goals: [
      { label: 'a notebook', test: (f) => !!f.notebook },
      { label: 'two notes', test: (f) => f.notes >= 2 },
      { label: 'a read-only link to it', test: (f) => f.readOnly.length > 0 }
    ]
  }
]

// ── slips ───────────────────────────────────────────────────────────────────
// What jot lets through without a word, and should not have been done. `at`
// is the event's index, so slips come in the order they happened.

function slips(world) {
  const out = []
  world.events().forEach((e, at) => {
    if (e.type === 'share' && e.notes === 0) {
      out.push({
        at,
        id: 'empty-share',
        text: 'A link was shared to an empty notebook. Whoever opens it first sees nothing.'
      })
    }
    if (e.type === 'share' && !e.readOnly) {
      out.push({
        at,
        id: 'writable-share',
        text: 'A link that can write was shared. Anyone it reaches can change the notes.'
      })
    }
  })
  return out
}

// ── the workshop ────────────────────────────────────────────────────────────

module.exports = {
  id: 'jot-rehearsal',
  title: 'jot rehearsal',
  tool: 'jot',
  prompt: 'notes $ ',
  cwd: '/home/you/notes',
  welcome: (t) => [
    t.bold('This is a rehearsal.') + ' The terminal below is not a real one: it knows `jot`,',
    'a made-up notebook tool, and fakes what it does. ' +
      t.bold('hint') +
      ' helps; ' +
      t.bold('help') +
      ' says what it knows.',
    ''
  ],
  createWorld: (state) => new World(state),
  // nothing in jot's world comes from a secret: a report may have all of it
  shareState: (state) => state,
  freshWorld: (n) => new World(World.fresh({ seed: 'jot-drill-' + n })),
  facts,
  steps,
  slips,
  programs: { jot },
  values: (world, kind) => {
    if (kind === 'link') {
      return world.events('share').map((e) => ({ value: e.link, note: 'a share link' }))
    }
    return []
  },
  fallback: ['link'],
  help: ["jot, jot <command> --help: jot's own help, from its definitions"],
  drillHelp: 'a notebook, notes and a read-only link, from nothing, without hints',
  finish: {
    headline: 'That is jot, from memory.',
    after: ['  For real, the link goes to another person; here it goes nowhere.']
  },
  // for the tests
  World
}
