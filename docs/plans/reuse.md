# Plan: reuse for other workshops

## Where things stand

Two ways of teaching Pear tools now exist, for two different needs:

|                | bare-workshopper (+ multisig-adventure)                     | bare-rehearsal (+ multisig-rehearsal)                    |
| -------------- | ----------------------------------------------------------- | -------------------------------------------------------- |
| The terminal   | real: the learner's own shell, with a sandboxed pear        | simulated: a fake shell running the tool's real grammar  |
| What it proves | the work really happened (a real link, a real signed drive) | the order of operations is right                         |
| Needs          | pear installed, a network, time                             | nothing but Bare                                         |
| Best for       | the first real run, after rehearsing                        | learning the sequence by repetition, before the real run |

They are meant to be used in that order: rehearse until the sequence is easy, then do it for real.

What moved into bare-rehearsal is everything that is not about multisig: the shell, the paparam
bridge, completion, the course engine, the screen, saving, the resize fallback, the text helpers,
and the test kit. multisig-rehearsal is now only its world, runners, steps, slips, the pear.json
editor and the links panel (about 3700 lines, of which 790 are the copied pear definition).

## Next, in order

1. **Publish bare-rehearsal**. multisig-rehearsal then depends on a version instead of
   `file:../bare-rehearsal`.
2. **Land the pear refactor** ([pear-cmd-definition.md](pear-cmd-definition.md)) and decide where
   the definition is published. Every pear workshop after that gets pear's grammar for free.
3. **A pear kit, shared by pear workshops.** An agent building a 3-command pear workshop from the
   docs copied about 250 lines from multisig-rehearsal: the definition, `usage` and `ansi`, pear's
   error shapes (`fail`, `refused`), link parsing (`parse`, `href`, `verlink`), the `outside`
   stand-in, touch, stage (with the STAGE prompt) and seed runners, and `npm pkg set`/`get` with its
   completion. Every pear workshop will need the same layer. Its shape depends on step 2: once pear
   exports its definition, the kit is runners and world helpers around it. A decision to make:
   a sibling module (`pear-rehearsal-kit`) or a `bare-rehearsal/pear` entry; a sibling keeps
   bare-rehearsal free of pear.
4. **A second pear workshop**, to find what is still multisig-shaped. Candidates, smallest first:
   - _Ship a first release_: touch, `npm pkg set upgrade`, make, stage, seed, install, then a second
     version reaching the installed copy. Steps 1 to 5 of multisig-rehearsal, on their own, for
     people who have never released. (An agent built a 3-step version from the docs as a trial; it
     was not kept.)
   - _Rotate a signer_: a quorum already in place, one key lost; what can and cannot change
     (pear.json's keys are for good, so a new multisig link and another bridge).
   - _Blind peers_: `pear identity`, `blind-peer start`, `seed --blind-peer`, `blind-peer request`;
     what stays seeded when the publisher goes offline.
5. **Share what both approaches duplicate.** `remeasure` and the `/dev/tty` check exist in both
   (`bare-workshopper/lib/terminal.js` and `bare-rehearsal/lib/terminal.js`). If bare-workshopper
   lives on, it can require them from bare-rehearsal, or both from a tiny module; not worth a
   package yet.
6. **Smaller gaps in the module**, as a workshop needs them:
   - typeahead while a command runs (keys are dropped now),
   - a real-terminal smoke test kit (multisig-adventure's `test/e2e/ptyhold.py` drives `npm start`
     in a pty; it could become `bare-rehearsal pty <workshop>`),
   - `bare-rehearsal new <dir>` to copy the jot template, if agents keep getting the copy wrong,
   - a workshop for a tool with no paparam definition (works today: a program is a function; there
     is no example of it).

## Making the next workshop with Claude

The repo is set up for it: `CLAUDE.md` (map, rules, findings), `docs/authoring.md` (the method,
with a checklist), the `new-rehearsal` skill, the jot template, and `bare bin.js check`, which tells
an agent exactly what is wrong without anyone driving the TUI. A prompt like "make a rehearsal of
<guide link> using bare-rehearsal" should be enough; what it cannot do alone is the real-terminal
run (step 13 of the method) and a macOS pass.
