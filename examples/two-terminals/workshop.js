// The template for a workshop with several terminals: a server started on
// one machine, used from another, stopped with ctrl+c where it runs.
//
//   bare ../../bin.js start workshop.js
//
// What it shows:
// - `terminals`: each has an id, a title, a machine and a folder. Terminals of
//   one machine stack; machines sit side by side; ctrl+t switches.
// - A runner knows where it runs: shell.machine, shell.cwd.
// - `isDir` makes `cd` work; `prompt` as a function follows it.
// - A hint's third element names the terminal; 'ctrl+c' as the command means
//   press it there.
// - Nothing runs across a restart, so createWorld(state) clears `up`.

class Rack {
  constructor(state) {
    // nothing runs across a restart
    this.state = state ? { ...state, up: false } : { up: false, pings: 0, stopped: 0 }
  }

  readFile() {
    return null
  }

  writeFile() {}

  listFiles(shell) {
    return shell.cwd === '/home/you' ? ['srv/'] : ['notes.md']
  }

  isDir(p) {
    return p === '/home/you' || p === '/home/you/srv'
  }
}

const workshop = {
  id: 'two-terminals',
  title: 'two terminals',
  createWorld: (state) => new Rack(state),
  facts: (world) => ({ ...world.state }),
  terminals: [
    { id: 'server', title: 'server (box)', machine: 'box', cwd: '/home/you/srv' },
    { id: 'client', title: 'client (laptop)', machine: 'laptop', cwd: '/home/you' }
  ],
  prompt: (shell) => `${shell.machine}:${shell.tilde()} $ `,
  programs: {
    async srv(args, io, shell) {
      if (shell.machine !== 'box') {
        io.err('srv: only on the box')
        return 1
      }
      shell.world.state.up = true
      io.out('serving, ctrl+c to stop')
      try {
        await io.untilInterrupt()
      } finally {
        shell.world.state.up = false
        shell.world.state.stopped++
      }
    },
    ping(args, io, shell) {
      if (!shell.world.state.up) {
        io.err('ping: nobody answers')
        return 1
      }
      shell.world.state.pings++
      io.out('pong')
    }
  },
  steps: [
    {
      id: 'up',
      title: 'Start the server',
      text: ['On the box.'],
      goals: [{ label: 'it is up', test: (f) => f.up, hint: () => ['srv', 'srv', 'server'] }]
    },
    {
      id: 'ping',
      title: 'Use it',
      text: ['From the laptop.'],
      goals: [{ label: 'a pong', test: (f) => f.pings > 0, hint: () => ['ping', 'ping', 'client'] }]
    },
    {
      id: 'down',
      title: 'Stop it',
      text: ['ctrl+c where it runs.'],
      goals: [
        {
          label: 'stopped',
          test: (f) => f.stopped > 0 && !f.up,
          hint: () => ['Stop it where it runs.', 'ctrl+c', 'server']
        }
      ]
    }
  ]
}

module.exports = workshop
