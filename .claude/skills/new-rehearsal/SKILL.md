---
name: new-rehearsal
description: Build a new terminal rehearsal (a simulated-terminal workshop) with bare-rehearsal, for teaching the order of operations of a CLI procedure such as a Pear release flow. Use when asked to make a workshop, rehearsal, tutorial or practice course for a command-line tool or guide in this repo or on top of bare-rehearsal, or to extend an existing one with new steps.
---

# New rehearsal

You are building a workshop for bare-rehearsal: a fake terminal that runs a real tool's command
grammar against a simulated world, with a course of steps. Read `CLAUDE.md` (rules and findings)
and `docs/authoring.md` (the method) first; this is the order of work.

## 1. Sources before code

Collect, and keep a list of, with file paths or URLs:

- the guide being rehearsed (the official procedure, step by step),
- the tool's source at a **tag**: its paparam command definition, and the files its error
  messages come from,
- its lock file, for the versions of packages whose definitions it uses.

Write the procedure down as numbered commands, each with why it must come where it does, where the
real tool refuses, what it lets through silently (slips), and what it waits for. Show this list to
the user before building if anything in it is a guess.

## 2. Start from the template

Make the new workshop its own repo or folder, next to the others:

```
<name>/
  package.json        bare-rehearsal, paparam, brittle, prettier, lunte (copy multisig-rehearsal's)
  bin.js              --fresh, --state, --no-save, then run() from index.js (copy multisig-rehearsal's)
  index.js            const { App, Shell, Course, run, store } = bind(workshop), and exports
  lib/workshop.js     the workshop object
  lib/world.js        state, the methods that change it, events
  lib/<tool>/definition.js   the tool's grammar (required, or copied from a tag with NOTICE)
  lib/<tool>/run.js   runners
  lib/course.js       facts, steps, slips
  test/index.js
  README.md, NOTICE, LICENSE
```

`examples/jot/workshop.js` has every part in one file: copy its shapes. In a copy outside this repo,
`require('../..')` becomes `require('bare-rehearsal')`.

## 3. Build in this order, checking as you go

1. The grammar: `cli(({ world, io, print, exit }) => define({...}), { kinds })`, with
   `withFallback(runners, …)` for the commands you do not simulate. Run `--help` lines through
   `rig(workshop).sh()` and compare with the real tool's text.
2. The world and runners, refusing exactly where the real tool does, with its strings.
3. `facts`, then the steps one at a time. After each step:

   ```sh
   bare node_modules/bare-rehearsal/bin.js check lib/workshop.js --log
   ```

   Do not move on until it passes up to that step. Problems name the step and the goal.

4. `slips`, each with a test that makes it happen.
5. The drill (`fresh: true`, `noHints`, goals covering everything).
6. Tab completion kinds for every argument that takes a long value.

## 4. Tests

In `test/index.js`, using `bare-rehearsal/testing` (bare-rehearsal's own `test/index.js` shows
`rig`, `screen`, `walk` and `complete` in use):

- the hints walk to the drill with no refusal, and the drill can be finished (`walk`),
- each refusal, in the tool's words,
- each slip,
- completion offers the right kind in each place,
- the drill finished through `screen()`, ending in the summary,
- nothing secret in the saved state, if anything is typed blind.

If the real tool can be run without side effects (as pear's `cmd/index.js` can, with a stub
sidecar), capture its help and usage output into `test/fixtures/` and test against it, like
multisig-rehearsal's `scripts/capture-pear-help.js`. Never guess a string you could capture.

## 5. Finish

- `npm run lint` and `npm test` pass; `check` passes.
- README: what it rehearses, how to run, the steps, **How close to the real thing**, **What is not
  like the real thing**.
- Tell the user plainly what you could not do: the run in a real terminal (`npm start`, resize,
  ctrl+c during a running command, leave and resume) needs a person or a pty harness, and macOS.

Do not commit, push or publish unless the user asks.
