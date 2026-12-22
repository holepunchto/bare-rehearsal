# Plan: let other programs use pear's command definitions

## Why

multisig-rehearsal parses what the learner types with pear's own command tree, so arguments,
flags, help and usage errors are pear's. Pear does not export that tree, so the rehearsal carries a
hand-made copy of `cmd/index.js` at v3.8.1 (`lib/pear/definition.js`, about 790 lines, with its
changes listed at the top). Moving to a newer pear means redoing that copy by hand.

Others would use the same thing: docs and shell completion generators, `paparam-mcp` (pear as MCP
tools), tests of `--menu`, and the next rehearsal.

## What stands in the way

1. **The tree is built inside the function that runs pear.** `cmd/index.js` exports
   `async (ipc, argv) => …`, which waits for the sidecar, then builds the tree with closures over
   `ipc`, `argv`, `console.log` and `Bare.exit`. There is no way to get the tree without a sidecar.
2. **Pear is not on npm.** Its package.json is `"private": true`. The `pear` package on npm
   (3.0.0) is the installer, not the CLI. So even an exported file cannot be required by others
   without a git dependency on the whole of pear (hypercore, rocksdb, native prebuilds: 950 MB of
   node_modules).

So there are two steps: a refactor inside pear (ready, below), then a decision about where the
definition is published.

## Step 1: a refactor PR to pear (ready)

[`pear-cmd-definition.patch`](pear-cmd-definition.patch), against pear `main` at `dc7c1ed`
(3.9.0-rc.0). It applies cleanly (`git apply --check`), and nothing was committed in pear.

- **New `cmd/definition.js`**: the whole tree, moved from `cmd/index.js` unchanged except for
  where it prints and exits:

  ```js
  const { cmd, groups, help, make } = require('./definition')({
    commands, // the runners by name, and `pear`, the root's own runner
    usage, // { header, footer }
    print, // (message, success): errors
    out, // plain output (default console.log)
    argv, // () => the argv being parsed (for --json errors)
    exit, // default Bare.exit
    fail // default Bare.exitCode = 1
  })
  ```

  It requires only paparam, pear-errors, `lib/cmd.js` (the global flags, paparam only), and the
  `command` blocks of pear-build's and pear-install's package.json. No IPC, terminal, hypercore or
  network. The `--menu` groups move with it, so a consumer can show pear's own menu.

- **`cmd/index.js`** keeps what needs a running pear: the runners table, the root runner (`pear -v`
  asks the sidecar for versions), `--relay`, `--menu`, the make plugin probe, and parsing.
  It goes from 911 to 170 lines.

- **`test/definition.test.js`**: 4 tests, 47 assertions, that build the tree with stub runners
  and no sidecar: a runner is called with its args, a usage error goes through `print` and exits 1,
  a `--json` usage error is one JSON line, `help` works, and every `--menu` entry names a real
  command. Added to `test/all.mjs` by hand (`npm run test:gen` runs the whole suite, which needs
  fixtures).

**Proof that nothing changes.** 57 command lines (help for every command at every depth,
`pear help <cmd>` for each, usage errors, a `--json` error) were run through `cmd/index.js` with a
stub sidecar before and after the change. The output and exit codes are byte-identical. The
capture script is multisig-rehearsal's `scripts/capture-pear-help.js`.

What that does not cover: `pear -v` and `--menu`, any runner actually running (the stub sidecar
answers nothing), pear's own test suite, and pear's repo-wide lint. Run those before opening the
PR.

To open it:

```sh
cd pear && git switch -c cmd-definition origin/main
git apply ../bare-rehearsal/docs/plans/pear-cmd-definition.patch
npm run lint && bare test/definition.test.js
```

A PR description, ready to paste:

> **Move the command tree into cmd/definition.js**
>
> `cmd/index.js` built pear's paparam tree inside the function that connects to the sidecar, so
> nothing could read pear's command definitions without a running pear. This moves the tree,
> unchanged, into `cmd/definition.js`: a function of the runners, `usage`, and where to print and
> exit. `cmd/index.js` keeps everything that needs IPC (`-v`, `--relay`, `--menu`, plugins) and
> wires the two together.
>
> No behaviour change: help for every command, usage errors and `--json` errors are byte-identical
> before and after (57 command lines, captured with a stub sidecar). New
> `test/definition.test.js` builds the tree with stub runners and needs no sidecar.
>
> This makes pear's grammar usable by docs and completion generators, MCP tooling, and simulated
> rehearsals of pear workflows.

## Step 2: where the definition is published (a decision for the pear maintainers)

| Option                                                                                           | For                                                                                                                                           | Against                                                                                                                |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **A. A small package, `pear-cmd`**, holding `definition.js` and `lib/cmd.js`; pear depends on it | Same pattern as `pear-install` exporting `./cmd` and pear-build keeping `command` in its package.json. Versioned with pear. Light to install. | One more package to release with pear. It depends on pear-build and pear-install for two `command` blocks (see below). |
| B. Add an export to the npm `pear` installer package                                             | No new package                                                                                                                                | Ties the installer's releases to the CLI's grammar; the installer is not the CLI.                                      |
| C. Keep copying from a tag                                                                       | Nothing to publish                                                                                                                            | After step 1 it is a one-file copy instead of a hand transform, but it still drifts.                                   |

**Recommended:** step 1 now; then A. Until A exists, C: after step 1 the copy in
multisig-rehearsal becomes `cmd/definition.js` and `lib/cmd.js` at a tag, verbatim.

Open point for A: depending on pear-build and pear-install installs their whole dependency trees
just to read two `command` objects. Either `define()` takes them as options (`specs: { build,
install }`, required lazily by default), or those packages publish their `command` blocks on their
own.

## What changes in multisig-rehearsal when it lands

- `lib/pear/definition.js` becomes `require('pear-cmd')` (or the verbatim copy), with the
  rehearsal's `print`, `out`, `exit` and `usage` passed in.
- `test/fixtures/pear-<version>-help.json`, captured from that pear version, keeps it honest: today
  57 of 57 command lines match pear v3.8.1.
- Moving to pear 3.9 also brings in what changed since 3.8.1: `pear make` became a plugin
  command, `seed --tail`, provision and stage dedup output, `install` in the sidecar.

## Related finding (separate, small)

bare-tui-paparam 0.2.0: `evaluateArgv` reads a bail only one level below the root, so a usage error
in a nested command (`pear multisig request` with no argument) is returned as if help were asked
for. bare-rehearsal works around it; the fix belongs in `readBail` (follow `.current` all the way
down).
