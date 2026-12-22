# bare-rehearsal

Build terminal rehearsals on [Bare](https://github.com/holepunchto/bare)

Teach complex cli commands via a workshop, in a safe termal-like environment.

A terminal that is not one, where a learner types a real tool's commands in order and sees what the tool would say,without touching the network or their machine.

- **The tool's real grammar.** Commands are parsed by the tool's own
  [paparam](https://github.com/holepunchto/paparam) definition, so arguments, flags, help and usage
  errors are the real ones. Only what the commands _do_ is simulated.
- **A world, not a script.** Commands change a simulated world. Goals test the world, so any
  correct way there counts.
- **A course.** Steps with goals, hints that nudge before they give the command, "slips" for
  mistakes the real tool lets through, and a drill: the whole procedure from nothing, without hints.
- **Just enough shell** for what guides have you type: quotes, `$(...)`, `$VAR`, `|`, `;`, `&&`,
  `> file`, `>> file`, `jq` paths, an editor stand-in, and tab completion of long keys and links.

Built on [bare-tui](https://github.com/holepunchto/bare-tui) and [bare-tui-paparam](https://github.com/holepunchto/bare-tui-paparam). The first workshop built with it is [multisig-rehearsal](https://github.com/holepunchto/multisig-rehearsal).

## Try the example

```sh
npm install
npm run jot     # bare bin.js start examples/jot/workshop.js
npm run check   # bare bin.js check examples/jot/workshop.js
```

## A workshop

A workshop is one object. The smallest complete one is [examples/jot/workshop.js](examples/jot/workshop.js); the full contract is in [lib/workshop.js](lib/workshop.js).

```js
const { cli, run } = require('bare-rehearsal')

const workshop = {
  id: 'jot-rehearsal', // state in ~/.jot-rehearsal, speed from JOT_REHEARSAL_SPEED
  title: 'jot rehearsal',
  tool: 'jot',
  createWorld: (state) => new World(state), // state is plain JSON, saved between runs
  facts: (world) => ({ notes: world.state.notes.length }),
  programs: {
    jot: cli(({ world, io, print, exit }) =>
      define({ commands: runners(world, io, print), print, exit })
    )
  },
  steps: [
    {
      id: 'add',
      title: 'Something in it',
      text: ['Add two notes.'],
      goals: [
        {
          label: 'two notes',
          test: (f) => f.notes >= 2,
          hint: () => ['`jot add` takes the note as its argument.', 'jot add "buy pears"']
        }
      ]
    }
  ],
  slips: (world) => [] // what jot let through that it should not have
}

run(workshop)
```

## Checking a workshop without a person

```sh
bare-rehearsal check workshop.js [--log]
```

Lints the workshop, follows its own hints from the first step (each hinted command must work as
written, move the world on, and slip nothing), proves the drill can be finished (every earlier step
again, in a fresh world), and draws the screen at sizes from 40x10 to 200x50.
Exits 0 when nothing is wrong. The same pieces are in `bare-rehearsal/testing` for a workshop's own
tests: `rig`, `walk`, `screen`, `fits`, `check`, and `play` / `replay` for sessions.

## API

- `run(workshop, opts)` opens it in this terminal. `opts`: `state` (file), `keep` (save between
  runs, default true), `fresh`, `speed`.
- `bind(workshop)` → `{ Shell, Course, App, run, store }` with the workshop in them.
- `cli(define, { kinds })` makes a shell program from a paparam definition; `withFallback(runners,
fallback)` fills in the commands a workshop does not simulate.
- `grammar.snapshot(root)` / `grammar.build(json, paparam, { runner, bail })`: a tool's paparam
  tree as JSON and back, for a tool whose definitions are mixed in with its runners.
- `terminals: [{ id, title, machine, cwd }]` in a workshop: several terminals on one world (a server
  running in one, a second machine in another), ctrl+t between them. A small pane scrolls with the
  mouse wheel, pgup/pgdn or shift+↑/↓, a click picks a terminal, and ctrl+o zooms one to full
  height. A click on a key, link or path copies it to the clipboard (OSC 52, and wl-copy, xclip,
  xsel or pbcopy when there), and `copy` copies the last one on screen (`copy invite`: the one on the last line
  saying "invite"; after `report`, `copy` and `copy report` copy the report's path). See
  `examples/two-terminals`.
- `Shell`, `Course`, `App`, `complete`, `parse`, `jq`, `lint`, `store`, `text`, `fake`: the parts.

## Feedback and reports

Every rehearsal keeps a journal of what happened, locally. **F2** (or `feedback`) adds a note about
the step in hand: stuck, missing docs, a poor hint. **`report`** writes the whole session, notes
and versions to one file for the learner to send; passwords typed at a prompt are not in it, nor
anything else from their machine. Two fields put the workshop's version in it:

```js
toolVersion: '3.8.1',
source: { dir: __dirname, package: require('./package.json') },
```

To read one: `bare-rehearsal digest report.json` (steps, stuck points, notes), and
`bare-rehearsal replay report.json workshop.js` (the session again on this version, and what
differs). With Claude Code, the `evaluate-report` skill turns a report into findings, patches with
tests, and issue drafts. See [docs/reports.md](docs/reports.md).

## Writing one

[docs/authoring.md](docs/authoring.md) is the method, from reading the tool's source to the
README's honesty sections. [CLAUDE.md](CLAUDE.md) is the map and what has been learned. With Claude
Code, the `new-rehearsal` skill walks through it.

## License

Apache-2.0
