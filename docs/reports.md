# Feedback, reports, and reading them

A rehearsal is also a way to see where people get stuck with a tool before they meet it for real:
which step, which mistake, which error message did not help. Every rehearsal keeps a journal of
what happened. A learner can add notes as they go, and send the whole thing back as one file. That
file can be read by a person, replayed against the workshop, and evaluated by Claude.

## What the learner sees

- **F2**, anywhere (at the prompt, while a command runs or asks for a password, in an editor):
  a note about the step in hand. Choose a kind with ←/→ (`stuck`, `docs`, `hint`, `bug`, `idea`,
  `other`), write, then press ctrl+s to keep it or esc to drop it. `feedback` opens the same form;
  `feedback stuck: the hint names a flag I can't find` keeps a note in one line.
- **`report [file]`** writes the report and says what is in it: how many commands, notes and
  steps, and that passwords typed at a prompt and anything else from their machine are not
  included. With no file, it goes beside the saved state:
  `~/.<id>/reports/<id>-<date>-<time>.json`. `copy` copies the path.
- At the end of the course, the summary suggests `report`.

Nothing leaves the machine unless the learner sends the file. A workshop can say where to send it
with `reportTo`.

## What is kept

The journal is a file of JSON lines beside the state (`~/.<id>/state.journal.jsonl`). Without a
state file (`--no-save`), it is kept in memory for that run. Its entries are listed at the top of
[lib/journal.js](../lib/journal.js):

- every line typed, with the folder it was typed in and the terminal;
- how each one ended (its exit code and time), with what it printed, trimmed to 40 lines and 4 KB.
  The rehearsal's own lines (ticks, step headers) are left out, and an answer to a prompt shows as
  the prompt only;
- hints asked for, goals met, slips, steps, drills, resets, editor saves, ctrl+c, and the notes.

`reset` does not clear the journal: a report covers the whole history. Starting with `--fresh` does:
it drops the saved rehearsal and its journal, so the next report holds only the new start.

What is never kept:

- **Passwords.** An answer to `io.password` is kept as a stand-in, `secret-1`, `secret-2`, …,
  the same one for the same password, so a replay still matches or mismatches the way the
  learner's did. That holds across runs: the state file keeps a salted digest of each password,
  mapped to its stand-in. The journal and the report never hold the digests. An answer to `io.ask`
  is kept as typed.
- **The world, when a journal begins part way.** A rehearsal saved before it kept a journal, or
  whose journal was deleted, starts its journal with a `snapshot`. A world can hold what is derived
  from a password (multisig-rehearsal keeps a PBKDF2 check per key). So the snapshot has the world
  only as the workshop's `shareState(state)` gives it, and none at all without one. Then replay says
  it cannot start where the learner was.
- **A password typed ahead.** Keys typed while a command is busy, and before it asks, are typed at
  the prompt after it ends, as a real terminal does. They are then a command line, and kept as one.
  Only answers typed at a prompt are protected.
- **Paths of theirs.** `report <file>` and `feedback <text>` are kept as the word alone: the note's
  text is in the note. The report holds the simulated world's paths (`/home/you/…`), never the
  real home folder, user name or host name.

## The report

```js
{
  report: 1,
  created, // ISO time
  session: { id, runs, started, terminal: { width, height } },
  about: {
    workshop: { id, title, stateVersion },
    package: { name, version },          // the workshop's package.json (from `source`)
    commit,                              // its checkout's HEAD, or null (npm, Pear: no .git)
    fingerprint,                         // sha256 of the files it ships: the real identity
    tool: { name, version },             // `tool`, `toolVersion`
    rehearsal: { version, commit, fingerprint },
    platform: { os, arch, bare }
  },
  progress: { step, index, finished, steps: [{ id, title, goals: [label] }] },
  stats: { commands, refused, hints, drills },
  journal: [entry]
}
```

**Versions.** `commit` says where to look, but a checkout can be dirty, and an install from npm or
Pear has no `.git`. `fingerprint` is computed from the files in package.json's `files`. The same
files give the same fingerprint wherever they came from. `bare bin.js about <workshop.js>` prints
what a report made here would say: run it at a commit, and if the fingerprint matches, that commit
is the one, clean. When the rehearsal is saved between runs, each `start` entry also has `about`,
so a learner who updates the workshop mid-way shows up.

A workshop gives what this needs with two fields (see [lib/workshop.js](../lib/workshop.js)):

```js
toolVersion: define.VERSION,
source: { dir: __dirname + '/..', package: require('../package.json') },
```

The fingerprint is checked against `npm pack`: the same files are hashed (all of `files`, and
package.json), and a packed tarball gives the same fingerprint as its checkout. It has not been
checked on a Pear build yet. Optional:

- `shareState(state)`, for snapshots (above);
- `normalize(line)`, for replay;
- `reportTo`, to say where reports go.

## Reading one

```sh
bare bin.js digest <report.json>                 # markdown: versions, steps, stuck points, notes
bare bin.js replay <report.json> <workshop.js>   # the session again, here: what differs
bare bin.js about <workshop.js>                  # this checkout's commit and fingerprint
```

**digest.** It shows a table of steps (time, commands, refusals, hints, slips, notes), then the
**stuck points**, each with the commands before it and what they printed. The rules that find
them:

- 3 or more refused commands in a row on one step;
- more than 3 minutes between commands on a step, within one run (a night between runs is not
  counted);
- the same command 3 times running;
- the same command hinted twice: they saw it, and asked again;
- every note.

**replay.** It plays the session again on the workshop as it is now, in a screen with nobody at
it, and does everything the learner did: commands in their terminals, answers (the stand-ins),
editor saves, ctrl+c, enter on an empty line. It goes through drills and resets, and through a
resume: where the learner left and came back, whatever was running stops, as it did for them. A
journal that began on a rehearsal already under way starts from its `snapshot`. Then it compares:

- the **trace** (commands, exit codes, goals met, slips, steps), which must be identical;
- the **output** of each command, with long keys masked, plus the workshop's own
  `normalize(line)` for anything else that differs every run.

A report made on another workshop is said first, and is never the same. Into a file or a pipe,
`replay`, `check` and `digest` print no colour codes (nor with `NO_COLOR` set).

On the version the learner had, replay shows the session reproduces. On a later version, the
differences are what changed for them. After a fix, the difference is the fix, on their path.

`testing.js` has the same thing as functions: `replay(report, workshop)`, `compare(a, b)`, and
`play(workshop)`, which plays a whole session on the screen the way a learner who follows every
hint would, journal and all. It is the quickest way to get a realistic report for a test.
`play(workshop, { until: '<step id>' })` stops at a step, which is how a workshop's test reaches a
learner's moment without their report; `s.panel()` is the step as drawn there.

## Evaluation by Claude

The `evaluate-report` skill ([.claude/skills/evaluate-report](../.claude/skills/evaluate-report/SKILL.md))
is the procedure. It starts from the deterministic tools above, so that Claude reasons about facts:
the digest, then replay at the report's version. It sorts each stuck point and note into one of
these:

- the workshop's text;
- a hint;
- a missing slip;
- the simulation being wrong about the tool;
- a gap in the tool's own docs;
- a tool UX problem or poor error message;
- fine, which is learning as intended.

It proposes fixes:

- workshop fixes as patches, each with a test that types the learner's command lines from the
  step where they were. Only the command lines: the report itself never goes into a repository;
- tool fixes as issue drafts, never filed.

It verifies each patch with the tests, lint, check and replay, then all of them applied in order
to a clean copy, and writes `<session>.md`. The evaluation quotes the learner's notes and output,
so it is kept as the report is: in a folder beside the report by default, not in the workshop's
repo. Tests and patches carry only the command lines the learner typed.

Run it in the workshop's repo, with the report somewhere readable:

```sh
claude "/evaluate-report ~/Downloads/multisig-rehearsal-20261220-1412.json"
```

### Later: in CI

The same skill runs headless. A sketch, not built yet:

- **Collect.** Learners attach the report to an issue on a template, or a form drops the file into
  a `reports/` folder of a private repo.
- **Evaluate.** A workflow on each new report checks out the workshop and runs
  `claude -p "/evaluate-report reports/<file>"`, with the tools the skill's Headless section lists.
  It posts `evaluations/<session>.md` as an issue comment, and its patch as a draft PR, for a
  person to merge or not.
- **Aggregate.** A weekly job reads every evaluation and digest, and ranks the steps and slips
  that stop people most often. That is what to fix first in the workshop, and what to raise with
  the tool's authors.

Reports hold what learners typed. Keep the repo private, and delete reports once evaluated if that
was the promise.

## Later: live sessions

A journal entry is one JSON object, and the journal writes each to every sink that has
`append(entry)`. A live session would be a hypercore sink: entries appended one to one, with JSON
encoding. The learner opts in (`--live`), and the core's key, printed on screen, is what they
share. A collector peer replicates the cores it is given, and runs the same digest and evaluation
on them, as reports arrive or as the session goes. Nothing of this is built. The sink option of
`Journal` is the seam it would use.
