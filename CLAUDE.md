# CLAUDE.md

Notes for anyone (human or model) working on bare-rehearsal or building a workshop with it. The
[README](README.md) says what it is. [docs/authoring.md](docs/authoring.md) is how to build a
workshop, step by step. This file is the map, the rules, and what has already been learned the
hard way.

## What this is

A module for building **rehearsals**: a terminal that is not one, where a learner types a real
tool's commands, in order, and sees what the tool would say, without touching the network or their
machine. The goal is to teach the **order of operations** of a procedure (the multisig migration,
say) by repetition, before doing it for real.

Three ideas carry it:

1. **The tool's real grammar.** Commands are parsed by the tool's own paparam definition, so
   arguments, flags, help and usage errors are the real ones. Only the runners are fake.
2. **A world, not a script.** Commands change a simulated world (plain JSON). Goals test the world,
   never the typed text, so any correct way of getting there counts.
3. **A course.** Steps with goals, hints that nudge before they tell, "slips" for mistakes the real
   tool lets through silently, and a drill at the end: the whole thing again, from nothing, without
   hints.

The first workshop built on it is
[multisig-rehearsal](../multisig-rehearsal) (16 steps, pear 3.8.1). The smallest complete one is
[examples/jot](examples/jot/workshop.js): copy it to start a new one.

## Commands

```sh
npm test                                          # brittle-bare test/index.js
npm run lint                                      # prettier --check . && lunte
bare bin.js check <workshop.js>                   # lint the workshop, walk its hints, draw it at 5 sizes
bare bin.js check <workshop.js> --log             # ... and print every hinted command and its output
bare bin.js start <workshop.js> [--fresh] [--no-save] [--state f]   # open it in this terminal
bare bin.js digest <report.json>                  # a learner's report, read: steps, stuck points, notes
bare bin.js replay <report.json> <workshop.js>    # their session again, here: what differs
bare bin.js about <workshop.js>                   # the commit and fingerprint a report made here would have
```

`check` is the loop for building a workshop: it exits 0 only when every hint, run as written, gets
through the course with no refusal, no stuck goal, no slip; when doing every step again in a fresh
world finishes the drill; and when the screen fits from 40x10 to 200x50. An agent cannot drive the
TUI; `check` and the `testing` entry are how it sees. What `check` cannot prove: that each slip can
happen (it does not know the wrong moves) and anything about a real terminal. Those need tests and
a person (or a pty harness).

## Map

| File                      | What it is                                                                                                                                                                       |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/workshop.js`         | **The contract**: every field of a workshop, defaults, `lint`. Read this first.                                                                                                  |
| `lib/shell.js`            | The fake terminal: quotes, `$()`, `$VAR`, `\|`, `;`, `&&`, `>`, `>>`, `#`; built-ins (cat ls rm echo pwd cd clear export jq, editors); the `io` a program gets                   |
| `lib/paparam.js`          | `cli(define, { kinds })`: a shell program from a paparam definition, with tab completion from its catalog                                                                        |
| `lib/course.js`           | Steps, latched goals, two-level hints, slips told once, the drill                                                                                                                |
| `lib/app.js`              | The bare-tui screen: header, step panel (+ optional side panel), terminal, footer; keys; the rehearsal's words                                                                   |
| `lib/complete.js`         | Tab completion: env vars, first words, then the program's own `.complete`                                                                                                        |
| `lib/terminal.js`         | `run()`: opens the App with bare-tui, with the resize fallback (see findings)                                                                                                    |
| `lib/store.js`            | Saving to `~/.<id>/state.json`, atomically                                                                                                                                       |
| `lib/journal.js`          | What happened, as JSON lines beside the state (in memory with nothing saved); every entry type is listed at its top                                                              |
| `lib/feedback.js`         | The F2 note form: a kind and some text                                                                                                                                           |
| `lib/report.js`           | `about` (versions, commit, fingerprint), `build` (the report), `digest` (markdown: steps, stuck points, notes)                                                                   |
| `docs/reports.md`         | Feedback, reports, replay, evaluation by Claude, and what CI and live sessions would add                                                                                         |
| `lib/text.js`             | Widths, wrapping that keeps colour, prose with `commands` in bold, colours                                                                                                       |
| `lib/fake.js`             | Deterministic made-up keys (z-base-32) and hashes                                                                                                                                |
| `testing.js`              | `rig`, `walk`, `screen` (`panel()`: the step as drawn), `fits`, `check`: driving a workshop without a person; `play`, `replay`, `compare`: a session, and the same session again |
| `bin.js`                  | `check`, `start`, `digest`, `replay`, `about`                                                                                                                                    |
| `lib/grammar.js`          | `snapshot(root)` → a paparam tree as JSON; `build(json, paparam, { runner, bail })` → the tree again, with other runners                                                         |
| `lib/clipboard.js`        | `copy(text, { output })`: OSC 52 and the platform's tool; `wordAt`, `lastValue` for click-to-copy and the `copy` word                                                            |
| `examples/jot/`           | The template workshop: a made-up tool, 3 steps and a drill                                                                                                                       |
| `examples/two-terminals/` | The template for several terminals: a server on one machine, used from another, stopped with ctrl+c                                                                              |
| `docs/plans/`             | Plans (repo only, not published): pear's definitions export, with a patch; reuse                                                                                                 |

`index.js` exports everything, plus `bind(workshop)` → `{ Shell, Course, App, run, store }` with the
workshop already in them.

## Rules (do not relitigate)

These were decided with the user. Changing one is a decision, not a cleanup.

1. **Order of operations, not a working result.** Nothing is really staged, signed or sent. The
   simulation only needs to be right about _what is allowed when_, and about what the tool says.
2. **Refuse only where the real tool refuses, in its words.** Take error strings from the tool's
   source, not from memory or a guess. Where the tool lets a mistake through, so does the rehearsal,
   and it becomes a **slip**, pointed out afterwards.
3. **The tool's grammar is the tool's.** Use its paparam definition unchanged where possible. If it
   must be copied (pear does not export its own yet, see `docs/plans/pear-cmd-definition.md`), copy
   it from a tag, keep its licence in NOTICE, and list every change at the top of the copy.
4. **Goals test the world, never the typed line.** A goal once met stays met for its step.
5. **Hints are a nudge first, then the exact command, and the command must work as written.**
   `check` runs every one of them.
6. **Say what is not real.** Every workshop's README has "How close to the real thing" and "What is
   not like the real thing". The header always says it is simulated.
7. **Never keep a secret the learner typed.** State is saved in the clear. Keep a salted digest if
   a check needs one (multisig-rehearsal does PBKDF2). The journal keeps a password typed at a
   prompt as a stand-in (`secret-1`), and `report <path>`, `feedback <text>` as the word alone.
   A report has the world only through the workshop's `shareState`.
8. **Reports are the learner's to send.** The journal is always kept, locally; nothing leaves the
   machine but a file they write with `report` and send themselves. A report holds no real path,
   user or host name. Evaluating one proposes patches and issue drafts; it files nothing.
9. **Bare only**, bare-tui for anything on screen. The maintainer pushes, publishes and releases;
   do not commit, push or publish unless asked.

## Measured findings

Each of these cost time once. Most of the odd-looking code exists because of one of them.

- **`npm start` may run with no controlling terminal.** An `npm` that is a wrapper starting a new
  session (seen with `sfw` from a fish function) leaves the app without one. The kernel then never
  sends SIGWINCH, and bare-tty only re-reads the size on SIGWINCH, so resizes were ignored.
  `lib/terminal.js` checks for `/dev/tty` and, without one, sends itself SIGWINCH once a second
  (bare-tty only emits `resize` when the size changed). Test terminal apps through `npm start` too,
  not just `bare bin.js`.
- **A lone escape arrives 500 ms late, as `{ name: 'escape', meta: true }`**, so `msg.is('escape')`
  is false. Check `msg.name === 'escape'`. Tests must wait about 600 ms after sending `\x1b`.
- **bare-tui-paparam 0.2.0's `evaluateArgv` only looks one level down for a bail.** A usage error in
  a nested subcommand (`pear multisig request` with no argument) comes back looking like a help
  request. `lib/paparam.js` tells them apart by whether the bail handler printed anything. Worth
  fixing upstream (`readBail` should follow `.current` all the way down).
- **paparam gives a subcommand its parent's header when the subcommand is added**, not when
  parsing. Since a nested command is built before its parent joins the root, only the root's direct
  subcommands show the header in `--help`. Real pear prints exactly that, so do not "fix" it: an
  earlier version copied headers down and was wrong at depth 2 (caught by diffing against real pear).
- **A help flag order comes from the object key order** of a package.json `command` block.
  `npm view <pkg> command` reorders keys; copy from the installed tarball, not from `npm view`.
- **Diff against the real tool, not against the source you copied.** multisig-rehearsal runs real
  pear's `cmd/index.js` with a stub sidecar (`scripts/capture-pear-help.js`) and compares 57 command
  lines; that found a missing footer and a wrong flag order that reading the source had not.
- **Check where scratch work goes.** `/tmp` can be RAM (tmpfs); a pear checkout plus builds runs to
  gigabytes. Put large scratch work on disk, and remove it when done.
- **ctrl+c must clear `pending` at once.** The command stays busy until its promise unwinds; with
  `pending` still set, the test kit thought it was waiting for input and the next key was dropped.
  Found by an agent building a workshop from the docs alone (below).
- **An agent built a workshop from these docs alone** (a 3-step first-release rehearsal of pear,
  2026-12-19). `check`, its tests and lint passed. What it had to dig out of the source is now in
  docs/authoring.md: steps advance on enter on an empty line, `untilInterrupt` rejects (change the
  world first), refusals need coded errors, the completer's `ctx`, latched goals versus slips. Its
  largest cost was copying about 250 lines of pear plumbing from multisig-rehearsal (see
  docs/plans/reuse.md: a shared pear kit).

- **Replay needs the screen, not the rig.** A session is more than commands: words (`next`,
  `drill yes`), enter on an empty line, editor saves, prompt answers and resumes all change what
  happens next. `replay` drives an App per run, restores the last one's state at a resume (what
  ran there stops, as it did), and answers prompts with the journal's stand-ins.
- **One editor slot.** F2 over an open editor must keep the editor and its promise (`under`), or
  the command that opened it never ends.
- **Ticks print while a server runs.** What the rehearsal prints (ticks, step headers, the summary)
  goes through `shell.say`, which marks the lines, so a command's captured output is only the
  command's.

## Status

- Works: the module, the jot example, multisig-rehearsal ported onto it (its 26 original tests pass
  unchanged apart from imports, plus the real-pear comparison), and a workshop built by an agent
  from the docs.
- Works too: a journal of every session, F2 notes, `report`, and `digest`/`replay` to read one
  (docs/reports.md); a session played and replayed the same on jot, two-terminals,
  multisig-rehearsal and hyperscion-workshop, across a leave and a resume.
- Not done: published to npm (multisig-rehearsal depends on it with `file:../bare-rehearsal`);
  a workshop for a tool without a paparam definition (possible: a program is just a function);
  macOS runs; reports evaluated in CI, and live sessions (docs/reports.md says how).
- Next: see [docs/plans/reuse.md](docs/plans/reuse.md).
