# Building a workshop

A workshop is one object (the contract is `lib/workshop.js`). This is the method that produced
[multisig-rehearsal](../../multisig-rehearsal) and [examples/jot](../examples/jot/workshop.js), in
the order that works.

## 1. Decide what is being rehearsed

Write down the procedure as the official guide gives it: the commands, in order, and _why_ each must
come where it does. That "why" becomes the step text and the hints. Note too:

- where the real tool **refuses** (wrong order, missing argument): the rehearsal refuses there,
- where it **lets a mistake through** silently: those are slips,
- where it **waits** for something outside (peers, other people): the rehearsal stands in for it
  (`io.enter('…')`: enter means "it happened"),
- what is **secret** (passwords): typed blind, never saved.

Keep it to the order of operations. The rehearsal does not need to produce a working result.

## 2. Get the tool's grammar

Commands are parsed by the tool's own paparam definition, wrapped with `cli()`:

```js
const { cli } = require('bare-rehearsal')
const pear = cli(({ world, io, print, exit }) =>
  define({ commands: runners(world, io), usage, print, exit })
)
```

- If the tool exports its definition, require it.
- If not, copy it from a **tag**, turn it into `define({ commands, print, exit, usage })`, keep the
  tool's licence in NOTICE, and list each change at the top of the file. Change nothing a learner
  can see: names, arguments, flags, summaries, descriptions, hints, validation, bail wording.
- Definitions that live in other packages (pear takes `build` and `install` from pear-build's and
  pear-install's package.json) come from the version the tag **locks** (its package-lock), copied
  from the installed tarball (key order is help order; `npm view` reorders keys).
- If the definitions are mixed in with their runners (hyperscion's 6700-line lib/cli.js), there is
  nothing to copy. **Snapshot it instead**: load the real tool's command tree in a script (building
  it runs nothing), `grammar.snapshot(root)` → JSON, saved in the workshop with the tool's version
  and commit. At run time, `grammar.build(json, paparam, { runner, bail })` makes the paparam tree
  again with the rehearsal's runners. Build with the paparam version the tool locks (layout and
  parsing differ between versions). Help layers the tool adds on top of paparam (a grouped root
  help) are code: copy those few functions. hyperscion-workshop's `scripts/snapshot-hs.js` and
  `lib/hs/program.js` do all of this.

## 3. Get the real strings

Every refusal and every line of output that matters is taken from the tool's source, with the
file it came from noted. Search the source for the error codes and messages. When output cannot be
taken from source (it comes from another program), say so in the README.

## 3a. One terminal or several

Most procedures happen in one terminal. Some need more: a server that keeps running while you
type elsewhere (`hs seed`), or two machines (sharing an invite with a remote one). Declare
`terminals: [{ id, title, machine, cwd }]`: each is a shell of its own on the same world (its own
folder, history and running command), ctrl+t switches, machines are drawn side by side and a
machine's terminals stack. The wheel scrolls the terminal under the pointer, a click picks one,
and ctrl+o zooms the focused one (for long output like `--help` in a small pane). A runner reads `shell.machine` and `shell.cwd` to know where it runs.
`examples/two-terminals` is the template.

- Give the world `isDir(path, shell)` and `cd` works; give `prompt` as `(shell) → text` and it
  follows the folder (`shell.tilde()` shortens it).
- A hint's third element names the terminal: `[nudge, command, 'hub']`. The command `'ctrl+c'`
  means press it there; `check` does, to stop what runs.
- What a command meets while it keeps running (a server is up) is ticked when it settles into
  running, not when it is stopped.
- Nothing runs across a restart: a world that records "the server is up" clears that in
  `createWorld(state)`.

## 4. The world

A class whose `state` is plain JSON (it is saved as is) and whose methods are the only way state
changes. Each change records an event (`{ type, ...data }`); goals and slips are worked out from
state and events.

- `readFile`, `writeFile(name, text, { redirect })`, `listFiles` (folders end in `/`), and
  optionally `removeFile`, `listDir`: the built-in cat, ls, rm, jq and `> file` use these.
- Made-up keys and links come from `fake.key(seed + counter)`: the same every run, so tests and
  saved rehearsals are stable. `fake` also has `z32(text, length)`, `hash(text)`, `isKey(text)`
  (52 z-base-32 characters) and `isZ32(text)`.
- Refuse with the tool's own error, **code and message**: an `Error` with `.code` set to the code
  the tool uses. A copied bail handler may treat an error without a known code as a crash (pear's
  prints `Unknown [ code: (none) ] <stack>`). multisig-rehearsal's world.js makes pear's errors
  with `fail(code)`, `refused(code, message)` and `multisigError(code, message)`.
- Things the real tool would wait for are instant unless waiting is the lesson.

## 5. The runners

One per command, by the names the definition uses. Each checks what the real one checks, changes the
world, and prints in the tool's layout through `print(text, success)` / `io.out`. A thrown error is
worded by the tool's bail handler.

A copied definition asks for a runner for **every** command the tool has. Give the ones you simulate
and a stand-in for the rest with `withFallback(table, (name) => runner)`; the stand-in should say
the rehearsal does not simulate that command (like `outside` in multisig-rehearsal's
`lib/pear/run.js`).

The definition's other inputs (pear's `usage` header and footer, the `print` marks) are the tool's
too: for pear, copy `usage` and `ansi` from multisig-rehearsal's `lib/pear/run.js`, which match pear
3.8.1's `lib/terminal.js`.

Interactive bits go through `io` (the full list is at the top of `lib/shell.js`):

- `io.password(label)`, `io.ask(label)`: a line typed blind, or shown.
- `io.untilInterrupt()`: a command that runs until ctrl+c, like `pear seed`. ctrl+c **rejects** it,
  so nothing after the `await` runs: change the world _before_ awaiting. The line then exits 130,
  which `check` accepts and the drill summary does not count as a refusal.
- `io.enter(label)`: waits for enter, which stands for something outside happening (seeders
  starting). ctrl+c rejects it too.
- `io.sleep(ms)`: a pause; 0 in tests. Use it where the real tool would wait on the network, with
  a dim line saying how long it would take. What is typed during a pause (or any command at work
  that asks nothing) is typed when it ends, enter included, as a terminal's type-ahead. While a
  command runs until ctrl+c, keys are dropped, as ctrl+c flushes a real terminal's input.

## 6. Facts, steps, goals, hints

- `facts(world)`: one derived view with everything goals and hints need (the current links, the
  latest request, …). Keep cleverness here, not in goals.
- A **step**: `{ id, act, title, text: [paragraph], goals }`. `act` groups steps in the header.
  Backticks in text become bold commands.
- A **goal**: `{ label, test(f), hint(f) → [nudge, command] }`. Test state, never typed text.
  The nudge says _why_; the command is exact and must run as written in the world the learner is
  likely in (use the real values from `f`: `pear stage ${link(f.old)} out/make`).
- Goals shared by several steps (a release done twice) come from one function of the round, so a
  later step does not tick early (`goals(round)` in multisig-rehearsal's course.js).
- No goal of a step may already be met when the step begins (`check` reports it).
- Goals **latch**: once met, met for that step. So if the wrong way also meets a goal, the goal can
  never teach the right way. Make the test specific to the right way (not "something was staged"
  but "a stage whose package.json carried the upgrade link"), and let the wrong way be a slip.
- A step is left only when the learner presses **enter on an empty line** (or types `next`) after
  its goals are met. Commands for the next step typed before that run, but count for the step in
  hand. In screen tests, send `'\r'` on an empty line between steps.

## 7. Slips

`slips(world) → [{ at, id, text }]`: walk the events and report what the tool let through that it
should not have (built before setting the upgrade link, committed without verifying…). `at` is
the event index. The screen says "pear said nothing, but: …" once per slip; the finish lists them.
The hinted path must have none (`check` reports any). `check` cannot know how to _cause_ a slip,
so each slip needs a test of its own that makes it happen.

## 8. The drill

The last step has `fresh: true`: it starts in a new world (`freshWorld(n)`), has no hints
(`noHints` says so), and its goals cover the whole procedure. `drill` restarts it. The summary at
the end counts commands and refusals in the drill and lists its slips.

`check` proves the drill can be finished: in a fresh world, it does every earlier step again by its
hints and tests the drill's goals. A drill goal that needs something no earlier step does fails
there.

## 9. Tab completion

Long values (keys, links, ids) are offered by tab with a note saying which is which. In `cli()`,
`kinds` maps each argument (paparam's camelCase name), flag value and rest to a kind; the workshop's
`values(world, kind)` lists items of a kind, newest first. `'file'` and `'command'` are built in.

Other programs can carry their own `.complete(tokens, prefix, ctx)` (multisig-rehearsal's `npm`
does): `tokens` are the words after the program's name, `prefix` the part of the word being
completed, and `ctx` is `{ shell, world, joined, values(kind) }`, where `joined` is true right after
an `=` (as in `upgrade=<tab>`). It returns `[{ value, note, open }]`; `open: true` means do not add a
space after it (`upgrade=`).

## 10. Editors

A file the learner must write (pear.json) is an editor: `editors: { 'pear.json': { open(world) →
form, save(world, value), auto(world) } }`. The form is a small bare-tui model (`update(msg) →
'save' | 'cancel' | null`, `view(w, h)`, `value()`); `auto` is what headless walks save. A file
changed some other way gets a note instead: `'package.json': 'Change it with npm pkg set here'`.

## 11. Check it

```sh
bare node_modules/bare-rehearsal/bin.js check lib/workshop.js --log
```

Fix whatever it reports, until it passes. Then write the workshop's own tests with
`bare-rehearsal/testing` (`rig`, `screen`, `walk`). bare-rehearsal's own `test/index.js` shows each
of them in use, against the jot example: typing through `screen()` to the summary, `complete()`,
ctrl+c, saving. `play(workshop, { until: '<step id>' })` gets a screen to a step by its hints. To
test what a step says, use the screen's `panel()`, the step as drawn: a phrase a command printed
cannot pass for it, and text cut off on a short screen fails. multisig-rehearsal's tests cover more
ground (refusals, every slip, the editor, a password) but predate the testing entry and build their
own rig.

What to test: refusals in the tool's words, each slip, completion offering the right kinds, the
drill to its summary through the screen, a typed password not saved.

## 12. Compare with the real tool

Run the real tool's command definitions with a stub backend and capture what it prints for help and
usage errors (multisig-rehearsal's `scripts/capture-pear-help.js`), save that as a fixture, and test
the rehearsal against it. Reading source is not enough: this is what found a missing footer and a
wrong flag order in multisig-rehearsal.

## 13. Run it in a real terminal

`npm start` the way the learner will (a wrapped `npm` can leave the app with no controlling terminal),
type the first steps, resize the window, press ctrl+c during a running command, leave and come back.

## 14. The README

What it rehearses, how to run it, the steps, and two sections that must be honest: **How close to
the real thing** (what is taken from source, what is approximated) and **What is not like the real
thing** (lengths, waits, other people, the network).

## 15. Reports

Give the workshop `toolVersion` (the version of the tool it copies) and `source: { dir, package }`
(its package folder and package.json), so a learner's report says which tool and which files it
was made on. If some output differs on every run (keys made at random, times), give it
`normalize(line)` so `replay` can tell a real difference from those. If its world holds anything
derived from a secret, give it `shareState(state)` to take that out; without one, a report keeps
no world at all. Add a
`test('a report replays the same')` with `play` and `replay` from `bare-rehearsal/testing`. Say in
the README where reports go (`reportTo`). See [reports.md](reports.md).

## Checklist

- [ ] `bare-rehearsal check` passes
- [ ] every refusal string has a source reference
- [ ] help and usage errors diffed against the real tool, as a test
- [ ] every slip has a test that makes it happen
- [ ] the drill can be finished through the screen
- [ ] nothing secret in the saved state
- [ ] run through `npm start` in a real terminal, resized, interrupted, resumed
- [ ] README says what is not real
- [ ] `toolVersion` and `source` set; a played session replays the same
