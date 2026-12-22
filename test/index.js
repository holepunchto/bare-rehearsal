const test = require('brittle')
const os = require('bare-os')
const path = require('bare-path')
const fs = require('bare-fs')
const { command, arg, flag, rest, summary, header, bail } = require('paparam')
const {
  bind,
  lint,
  cli,
  withFallback,
  grammar,
  clipboard,
  parse,
  jq,
  complete,
  text
} = require('..')
const { rig, walk, screen, fits, check, play, replay } = require('../testing')
const report = require('../lib/report')
const jot = require('../examples/jot/workshop')

// A workshop to break, one field at a time.
function broken(change) {
  const w = {
    ...jot,
    steps: jot.steps.map((s) => ({ ...s, goals: s.goals.map((g) => ({ ...g })) }))
  }
  change(w)
  return w
}

// ── the contract ────────────────────────────────────────────────────────────

test('the example workshop passes its own check', async (t) => {
  const result = await check(jot)
  t.alike(result.problems, [])
  t.ok(result.ok)
  t.is(result.reached, 'drill', 'walked as far as the drill')
  t.alike(
    result.log.map((l) => l.command),
    ['jot init', 'jot add "buy pears"', 'jot add "buy pears"', 'jot share --read-only']
  )
})

test('lint names what is missing', (t) => {
  t.alike(lint(jot), [])
  t.ok(lint({}).some((p) => p.startsWith('id:')))
  const noHint = lint(broken((w) => delete w.steps[0].goals[0].hint))
  t.ok(
    noHint.some((p) => p.includes('steps[0] (init).goals[0].hint')),
    noHint.join('; ')
  )
  const twice = lint(broken((w) => (w.steps[1].id = 'init')))
  t.ok(twice.some((p) => p.includes('used twice')))
  const badWorld = lint(broken((w) => (w.createWorld = () => ({ state: {} }))))
  t.ok(badWorld.some((p) => p.includes('world.readFile')))
  t.exception(() => bind({ id: 'x' }), /Not a workshop/)
})

test('walk finds a hint that is refused, one that goes nowhere, and a goal met on arrival', async (t) => {
  let res = await walk(broken((w) => (w.steps[1].goals[0].hint = () => ['', 'jot ad "x"'])))
  t.ok(res.problems.some((p) => p.includes('refused') && p.includes('jot ad "x"')))

  res = await walk(broken((w) => (w.steps[1].goals[0].hint = () => ['', 'jot list'])))
  t.ok(res.problems.some((p) => p.includes('not met after running its hint')))

  res = await walk(broken((w) => (w.steps[1].goals[0].test = () => true)))
  t.ok(res.problems.some((p) => p.includes('already met when the step begins')))

  res = await walk(broken((w) => (w.steps[2].goals[0].hint = () => ['', 'jot share'])))
  t.ok(
    res.problems.some((p) => p.includes('not met after')),
    'a writable share is not the goal'
  )
  t.ok(res.problems.some((p) => p.includes('a slip on the hinted path (writable-share)')))
})

test('fits reports nothing for a screen that fits', async (t) => {
  t.alike(await fits(jot), [])
})

// ── the shell ───────────────────────────────────────────────────────────────

test('just enough shell', async (t) => {
  t.alike(
    parse(`a "b c" 'd $X' e\\ f`)[0].pipeline[0].words.map((w) => w.map((p) => p.v).join('')),
    ['a', 'b c', 'd $X', 'e f']
  )
  t.is(parse('a | b > f.txt; c && d').length, 3)
  t.is(parse('a # a comment').length, 1)
  t.exception(() => parse('echo "open'))
  t.exception(() => parse('echo $(open'))
  t.alike(
    jq('select(.tag == "final") | .data.x', '{"tag":"y"}\n{"tag":"final","data":{"x":1}}'),
    [1]
  )

  const r = rig(jot)
  let res = await r.sh('jot share')
  t.is(res.code, 1, 'share before init is refused by the runner')
  t.ok(res.out.includes('✖ No notebook here'))
  await r.sh('jot init')
  res = await r.sh('L=$(jot share --json | jq -r .data.link); echo "got $L"')
  t.ok(/^got jot:\/\/[a-z0-9]{52}$/.test(res.out), res.out)
  res = await r.sh('jot list > list.txt && cat list.txt')
  t.is(res.out, '(no notes)', 'only standard output is captured')
  res = await r.sh('echo more >> list.txt && cat list.txt')
  t.is(res.out, '(no notes)\nmore', '>> appends')
  res = await r.sh('rm list.txt && ls')
  t.is(res.out, '')
  res = await r.sh('false && echo no')
  t.is(res.code, 127)
  t.absent(res.out.includes('\nno'))
  t.ok(res.out.includes('this terminal knows: jot · cat'), 'the workshop first')
  res = await r.sh('nano notes.txt')
  t.ok(res.out.includes('nothing to edit'))
})

test('editors: a form for one file, a note for another', async (t) => {
  let saved = null
  const w = {
    ...jot,
    editors: {
      'jot.json': {
        open: () => ({}),
        save: (world, value) => (saved = value),
        auto: () => ({ ok: 1 })
      },
      'package.json': 'Change it with npm here.'
    }
  }
  const r = rig(w)
  let res = await r.sh('vim jot.json')
  t.is(res.code, 0)
  t.alike(saved, { ok: 1 }, 'a headless rig saves what auto gives')
  res = await r.sh('nano package.json')
  t.is(res.code, 1)
  t.ok(res.out.includes('Change it with npm here.'))
  res = await r.sh('code other.txt')
  t.ok(res.out.includes('The file to edit here is jot.json: code jot.json'))
})

// ── a paparam program ───────────────────────────────────────────────────────

function tool() {
  const runs = []
  const program = cli(
    ({ print, exit }) =>
      command(
        'tool',
        header('TOOL HEADER'),
        command(
          'group',
          summary('a group'),
          command(
            'leaf',
            summary('a leaf'),
            arg('<link>', 'a link'),
            rest('[...ids]', 'ids'),
            flag('--peer <key>', 'a peer'),
            flag('--mode <mode>', 'a mode').choices(['a', 'b']),
            (cmd) => {
              runs.push(cmd.args.link)
              if (cmd.args.link === 'boom') throw new Error('it went boom')
              print('ran ' + cmd.args.link, true)
            }
          )
        ),
        bail((b) => {
          print(b.err ? b.err.message : b.reason, false)
          exit(1)
        })
      ),
    { kinds: { args: { link: 'link' }, flags: { peer: 'peer' }, rest: 'id' } }
  )
  const w = {
    ...jot,
    programs: { tool: program },
    values: (world, kind) => [{ value: kind + '-1' }, { value: kind + '-2' }]
  }
  return { w, runs, program }
}

test('a paparam program: runs, usage errors, help', async (t) => {
  const { w, runs } = tool()
  const r = rig(w)
  let res = await r.sh('tool group leaf x')
  t.is(res.code, 0)
  t.ok(res.out.includes('✔ ran x'))
  t.alike(runs, ['x'])

  res = await r.sh('tool group leaf')
  t.is(res.code, 1, 'a usage error in a nested command is an error, not help')
  t.ok(res.out.includes('MISSING_ARG'))

  res = await r.sh('tool group --help')
  t.is(res.code, 0)
  t.ok(res.out.includes('TOOL HEADER'), "a direct subcommand's help has the root's header")
  res = await r.sh('tool group leaf --help')
  t.is(res.code, 0)
  t.ok(res.out.includes('a leaf'))
  t.absent(res.out.includes('TOOL HEADER'), 'a deeper one does not, as with the real tool')

  res = await r.sh('tool group leaf boom')
  t.is(res.code, 1)
  t.ok(res.out.includes('✖ it went boom'), 'a runner that throws is worded by bail')
})

test('a paparam program: tab offers what fits the place', (t) => {
  const { w } = tool()
  const r = rig(w)
  const at = (line) => complete(line, line.length, { shell: r.shell, words: ['hint'] }).items
  const values = (line) => at(line).map((i) => i.value)
  t.alike(values('to'), ['tool'])
  t.alike(values('h'), ['hint'])
  t.alike(values('tool '), ['group'])
  t.alike(values('tool group '), ['leaf'])
  t.alike(values('tool group leaf '), ['link-1', 'link-2'], 'an argument, by its kind')
  t.alike(values('tool group leaf link-1 '), ['id-1', 'id-2'], 'the rest, by its kind')
  t.alike(values('tool group leaf link-1 id-1 '), ['id-2'], 'not the same one twice')
  t.alike(values('tool group leaf --peer '), ['peer-1', 'peer-2'], 'a flag value, by its kind')
  t.alike(values('tool group leaf --mode '), ['a', 'b'], "a flag's choices")
  t.ok(values('tool group leaf --').includes('--peer'))
  r.shell.env.X = 'y'
  t.alike(values('echo $'), ['$X'])
})

test('a runners table with a stand-in for what it lacks', (t) => {
  const own = () => 'own'
  const table = withFallback({ touch: own }, (name) => () => 'stand-in for ' + name)
  t.is(table.touch(), 'own')
  t.is(table.gc(), 'stand-in for gc')
})

test('a grammar as data, and back: the same help and the same parse', (t) => {
  const paparam = require('paparam')
  const made = () =>
    command(
      'tool',
      summary('a tool'),
      flag('--version|-v', 'print the version'),
      command(
        'add',
        summary('add a thing'),
        arg('<name>', 'its name').hint('any name'),
        arg('[dir]', 'where'),
        flag('--tag|-t <tag>', 'a tag').multiple(),
        flag('--mode <m>', 'how').choices(['a', 'b']),
        flag('--count <n>', 'how many').default(3),
        flag('--no-color', 'plain'),
        flag('--secret', 'not shown').hide(),
        () => {}
      ),
      command(
        'group',
        summary('a group'),
        command('inner', summary('inside'), rest('[...words]', 'words'), () => {})
      ),
      command('old', summary('hidden'), () => {}).hide()
    )
  const real = made()
  const json = grammar.snapshot(real)
  t.alike(grammar.paths(json), ['', 'add', 'group', 'group inner', 'old'])
  const ran = []
  const again = grammar.build(json, paparam, {
    runner: (path) => (path === 'add' ? (cmd) => ran.push(cmd.args.name) : null)
  })
  t.alike(grammar.snapshot(again), json, 'the data survives the trip')
  const at = (root, path) =>
    path
      .split(' ')
      .filter(Boolean)
      .reduce((c, n) => c._definedCommands.get(n), root)
  for (const path of grammar.paths(json)) {
    t.is(at(again, path).help(), at(real, path).help(), `help: ${path || 'root'}`)
  }
  again.parse(['add', 'x', '-t', 'a', '-t', 'b'])
  t.alike(ran, ['x'], 'the rehearsal runner runs')
  t.is(at(again, 'add').flags.count, 3)
})

// ── the course ──────────────────────────────────────────────────────────────

test('goals latch, hints nudge before they tell, slips are told once', async (t) => {
  const { Course } = bind(jot)
  const r = rig(jot)
  const course = new Course()
  let h = course.hint(r.world)
  t.absent(h.command, 'a nudge first')
  t.ok(h.more)
  h = course.hint(r.world)
  t.is(h.command, 'jot init', 'then the command')

  await r.sh('jot init')
  t.ok(course.done(r.world))
  course.next()
  await r.sh('jot add a')
  await r.sh('jot add b')
  t.ok(course.done(r.world))
  r.world.state.notebook.notes = []
  t.ok(course.done(r.world), 'a goal once met stays met')

  await r.sh('jot share')
  t.is(course.news(r.world).length, 2, 'an empty share, and a writable one')
  t.is(course.news(r.world).length, 0, 'each told once')

  t.is(course.restart().id, 'drill')
  t.alike(course.told, [])
  t.is(course.hint(r.world).text.includes('No hints'), true)
  t.alike(
    new Course(JSON.parse(JSON.stringify(course))).toJSON(),
    course.toJSON(),
    'saved and read back'
  )
})

test('walk proves the drill can be finished, and says which goal cannot', async (t) => {
  let res = await walk(jot)
  t.alike(res.drill.unmet, [])
  res = await walk(
    broken((w) => {
      const drill = w.steps[w.steps.length - 1]
      drill.goals.push({ label: 'three notes', test: (f) => f.notes >= 3 })
    })
  )
  t.alike(res.drill.unmet, ['three notes'])
  t.ok(res.problems.some((p) => p.includes('"three notes" is not met by doing every earlier step')))
  t.is(res.drill.log.length, 4, 'the replay is logged apart from the walk')
  t.is(res.log.length, 4)
})

// ── the screen ──────────────────────────────────────────────────────────────

test('typing through a workshop to its summary', async (t) => {
  const s = screen(jot)
  s.resize(100, 30)
  t.ok(s.shown().includes('jot rehearsal'))
  t.ok(s.shown().includes('step 1 of 4'))
  await s.type('jo\t')
  t.is(s.app.input, 'jot ')
  await s.type('in\t\r')
  t.ok(s.shown().includes('✔ there is a notebook in this folder'))
  await s.type('\r')
  t.is(s.app.course.step.id, 'add')
  await s.type('jot add one\rjot add two\r\r')
  await s.type('jot share\r')
  t.ok(s.shown().includes('! jot said nothing, but: A link that can write'))
  await s.type('jot share -r\r\r')
  t.is(s.app.course.step.id, 'drill')
  t.is(s.app.world.state.notebook, null, 'the drill is a new world')
  await s.type('jot init\rjot add one\rjot add two\rjot share --read-only\r\r')
  t.ok(s.app.course.finished)
  s.resize(100, 50)
  t.ok(s.shown().includes('That is jot, from memory.'))
  t.ok(s.shown().includes('4 commands in the drill, 0 of them turned away.'))
  t.ok(s.shown().includes('Nothing slipped past that jot would have let through wrongly.'))
})

test('ctrl+c stops a command that runs until stopped, and the next key is not lost', async (t) => {
  const w = { ...jot, programs: { ...jot.programs, hold: (args, io) => io.untilInterrupt() } }
  const s = screen(w)
  s.resize(100, 30)
  await s.type('hold\r')
  t.is(s.app.shell.pending.kind, 'wait')
  t.ok(s.shown().includes('running until you stop it: ctrl+c'))
  await s.type('\x03jot init\r')
  t.absent(s.app.shell.busy)
  t.ok(s.f().notebook, 'the line typed after ctrl+c ran')
  t.is(s.app.stats.refused, 0, 'a stopped command is not a refusal')
})

test('keys typed while a command is at work are typed when it ends, enter included', async (t) => {
  let open
  const gate = new Promise((resolve) => (open = resolve))
  const slow = async (args, io) => {
    await gate
    io.out('slow done')
  }
  const s = screen({ ...jot, programs: { ...jot.programs, slow } })
  s.resize(100, 30)
  await s.type('slow\r')
  t.ok(s.app.shell.busy)
  await s.type('jot init\r')
  t.absent(s.f().notebook, 'not yet: slow is at work')
  open()
  await new Promise((resolve) => setTimeout(resolve, 20))
  t.ok(s.f().notebook, 'the line typed ahead ran once slow ended')
  t.absent(s.app.shell.busy)
  const shown = s.shown()
  t.ok(shown.indexOf('slow done') < shown.lastIndexOf('jot init'), 'in the order typed')
})

test('ctrl+c drops what was typed ahead', async (t) => {
  let open
  const gate = new Promise((resolve) => (open = resolve))
  const slow = async () => {
    await gate
  }
  const s = screen({ ...jot, programs: { ...jot.programs, slow } })
  s.resize(100, 30)
  await s.type('slow\r')
  await s.type('jot init\r')
  await s.type('\x03')
  open()
  await new Promise((resolve) => setTimeout(resolve, 20))
  t.absent(s.f().notebook, 'the line typed before ctrl+c never ran')
})

// ── several terminals ──

const twoTerminals = require('../examples/two-terminals/workshop')

test('several terminals: a command left running in one while another works', async (t) => {
  const res = await check(twoTerminals)
  t.alike(res.problems, [])
  t.alike(
    res.log.map((l) => [l.terminal, l.command, l.code]),
    [
      ['server', 'srv', null],
      ['client', 'ping', 0],
      ['server', 'ctrl+c', 130]
    ]
  )

  const r = rig(twoTerminals)
  t.is((await r.sh('ping', 'client')).code, 1, 'nothing runs yet')
  t.is((await r.sh('srv', 'client')).code, 1, 'each terminal knows its machine')
  t.ok((await r.sh('srv', 'server')).running)
  t.ok((await r.sh('ls', 'server')).busy, 'a busy terminal takes nothing else')
  t.is((await r.sh('ping', 'client')).out, 'pong')
  t.is((await r.sh('ctrl+c', 'server')).code, 130)
  t.absent(r.world.state.up)
})

test('several terminals: cd, a prompt that follows it, ls where you are', async (t) => {
  const r = rig(twoTerminals)
  const client = r.shells.client
  t.is(client.prompt, 'laptop:~ $ ')
  t.is((await r.sh('ls', 'client')).out, 'srv/')
  t.is((await r.sh('cd srv', 'client')).code, 0)
  t.is(client.prompt, 'laptop:~/srv $ ')
  t.is((await r.sh('ls', 'client')).out, 'notes.md')
  t.is((await r.sh('cd ../nope', 'client')).out, 'cd: ../nope: No such file or directory')
  t.is((await r.sh('cd ~', 'client')).code, 0)
  t.is(client.cwd, '/home/you')
  t.is(r.shells.server.cwd, '/home/you/srv', 'the other terminal stays where it was')
})

test('several terminals on screen: side by side, ctrl+t, a hint that names one', async (t) => {
  const s = screen(twoTerminals)
  s.resize(124, 34)
  t.ok(s.shown().includes('terminals · simulated · ctrl+t switches'))
  t.ok(s.shown().includes(' server (box) '))
  t.ok(s.shown().includes(' client (laptop) '))

  await s.type('srv\r')
  t.ok(s.app.terms[0].shell.pending, 'srv runs in the server terminal')
  t.ok(
    s.app.terms[0].shell.lines.some((l) => text.strip(l).includes('✔ it is up')),
    'what a running command met is ticked while it runs'
  )
  t.ok(/server \(box\) running/.test(s.shown()))
  await s.type('\x14')
  t.is(s.app.terms[s.app.focus].id, 'client')
  await s.type('\r') // step 1 done: on to the next
  await s.type('hint\r')
  await s.type('ping\r')
  t.ok(s.f().pings === 1)
  await s.type('\r')
  await s.type('hint\rhint\r')
  t.ok(s.shown().includes('in server (box) (ctrl+t switches terminal):'))
  t.ok(s.shown().includes('press ctrl+c'))
  await s.focus('server')
  await s.type('\x03')
  t.absent(s.f().up)
  t.ok(s.shown().includes('✔ stopped'), 'the tick shows where the command ran')

  s.resize(60, 16)
  const narrow = s.shown()
  t.ok(narrow.includes(' server (box) ') && narrow.includes('client (laptop)'))
  t.ok(narrow.includes('ctrl+t switches'), 'too narrow for two: one, and a line naming both')
  t.alike(await fits(twoTerminals), [])
})

test('scrolling a small terminal: the wheel where the pointer is, a click to pick one, ctrl+o to zoom', async (t) => {
  const s = screen(twoTerminals)
  s.resize(124, 34)
  await s.focus('client')
  for (let i = 0; i < 3; i++) await s.type('help\r') // more than the pane holds
  await s.type('\x14') // back to the server, which runs something
  await s.type('srv\r')
  s.shown()
  const pane = (id) => s.app._panes.find((p) => p.term.id === id)
  const client = pane('client')
  const wheel = (button, p) =>
    s.app.update({ type: 'mouse', action: 'wheel', button, x: p.x + 2, y: p.y + 2 })

  wheel('wheelup', client)
  wheel('wheelup', client)
  t.is(s.app.terms[1].scroll, 6, 'the wheel scrolls the terminal under the pointer')
  t.is(s.app.focus, 0, 'without moving the focus')
  t.ok(/client \(laptop\) ↑6/.test(s.shown()), 'its title says it is scrolled back')
  wheel('wheeldown', client)
  t.is(s.app.terms[1].scroll, 3)

  await s.type('\x1b[5~') // pgup, while srv runs in the server terminal
  t.ok(s.app.terms[0].scroll > 0, 'pgup scrolls while a command runs')
  await s.type('\x1b[6~\x1b[6~\x1b[6~')
  t.is(s.app.terms[0].scroll, 0)

  s.app.update({ type: 'mouse', action: 'press', button: 'left', x: client.x + 1, y: client.y + 1 })
  t.is(s.app.terms[s.app.focus].id, 'client', 'a click types in the terminal clicked')

  const before = s
    .shown()
    .split('\n')
    .filter((l) => l.includes('this terminal knows')).length
  await s.type('\x0f') // ctrl+o
  t.ok(s.app.zoom)
  const zoomed = s.shown()
  t.ok(zoomed.includes('ctrl+o all'), 'zoomed: one terminal, and how to come back')
  t.absent(zoomed.includes('│'), 'no column beside it')
  t.is(s.app._panes.length, 1)
  t.ok(s.app._panes[0].h > client.h, 'taller than it was')
  t.ok(zoomed.split('\n').filter((l) => l.includes('this terminal knows')).length >= before)
  await s.type('\x0f')
  t.absent(s.app.zoom)
  t.ok(s.shown().includes('│'), 'back to side by side')
  await s.focus('server')
  await s.type('\x03')
})

test('the clipboard: OSC 52, a tool, and the word under a click', async (t) => {
  t.is(clipboard.base64(clipboard.utf8('hello')), 'aGVsbG8=')
  t.is(clipboard.base64(clipboard.utf8('é✓')), 'w6ninJM=')
  t.is(clipboard.osc52('hi'), '\x1b]52;c;aGk=\x07')

  const sent = []
  const output = { write: (s) => sent.push(s) }
  t.is(await clipboard.copy('k', { output, programs: [['cat', []]] }), 'cat', 'a tool took it')
  t.alike(sent, ['\x1b]52;c;aw==\x07'], 'and the terminal was told too')
  t.is(
    await clipboard.copy('k', { output, programs: [['no-such-clipboard-tool', []]] }),
    'terminal',
    'no tool: OSC 52 alone'
  )
  t.alike(clipboard.tools('darwin', {}), [['pbcopy', []]])
  t.is(clipboard.tools('linux', { WAYLAND_DISPLAY: 'w' })[0][0], 'wl-copy')
  t.alike(clipboard.tools('linux', {}), [], 'no display: nothing to run')

  const key = 'q1fw8zkprzw8gx5iirb3iup846b8pf1nipqwzgk85ksreq711tpo'
  const line = `hs: not a writer, ask a writer to run \`hs add-writer ${key}\``
  t.is(clipboard.wordAt(line, line.indexOf(key) + 5), key, 'backticks are not part of it')
  t.is(clipboard.wordAt(line, 1), null, 'a short word is not copied')
  t.is(clipboard.wordAt('into /home/you/agent-3: 4 file(s)', 8), '/home/you/agent-3')
  t.is(clipboard.lastValue(['invite ' + key, 'main #1 abc']), key)
})

test('a click on a key copies it, wrapped over rows or not; `copy` takes the last one', async (t) => {
  const copied = []
  const s = screen(jot, { clipboard: (v) => copied.push(v) })
  s.resize(40, 24) // narrow: the 52-character link wraps
  await s.type('jot init\r')
  await s.type('jot share\r')
  const link = s.app.shell.lines.map(text.strip).find((l) => l.startsWith('jot://'))
  t.ok(link, 'a link to copy')
  const rows = s.shown().split('\n')
  const y = rows.findIndex((r) => r.includes('jot://'))
  s.app.update({ type: 'mouse', action: 'press', button: 'left', x: 30, y: y + 1 }) // its 2nd row
  t.alike(copied, [link], 'the whole link, from the row it wraps onto')
  t.ok(s.shown().includes('copied jot://'), 'the status row says so')
  await s.type('x')
  t.absent(s.shown().includes('copied jot://'), 'until the next key')

  s.app.update({ type: 'mouse', action: 'press', button: 'left', x: 2, y: rows.length - 4 })
  t.is(copied.length, 1, 'a click on no long word copies nothing')

  await s.type('\x7fcopy\r')
  t.alike(copied, [link, link], '`copy`: the last key or link on screen')
  const invite = 'b'.repeat(30)
  const writer = 'c'.repeat(24)
  await s.type(`echo "invite    ${invite}"\r`)
  await s.type(`echo "writer    ${writer} (writable)"\r`)
  await s.type('copy\r')
  t.is(copied[2], writer, '`copy`: the last one')
  await s.type('copy invite\r')
  t.is(copied[3], invite, '`copy invite`: the one on the last line that says "invite"')
  await s.type('copy nothing-like-it\r')
  t.is(copied.length, 4, 'no such line: nothing copied')
})

test('copy after report takes the report path, not the key before it, and keeps it out of the journal', async (t) => {
  const dir = path.join(os.tmpdir(), 'bare-rehearsal-copy-' + Date.now())
  fs.mkdirSync(dir, { recursive: true })
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  const copied = []
  const s = screen(jot, { clipboard: (v) => copied.push(v) })
  s.resize(200, 30) // wide: a long tmpdir (macOS) would wrap, and not be found
  await s.type('jot init\r')
  await s.type('jot share\r')
  const link = s.app.shell.lines.map(text.strip).find((l) => l.startsWith('jot://'))
  t.ok(link, 'a link on screen before the report')
  const file = path.join(dir, 'r.json')
  await s.type(`report ${file}\r`)
  await s.type('copy\r')
  t.alike(copied, [file], '`copy` right after report: its path, as report says')
  t.ok(s.shown().includes('copied ' + file))
  await s.type('copy report\r')
  t.is(copied[1], file, '`copy report`: the path, whatever came after')
  await s.type(`echo "${'d'.repeat(24)}"\r`)
  await s.type('copy\r')
  t.is(copied[2], 'd'.repeat(24), 'a key printed after the report: `copy` takes that')
  await s.type('copy report\r')
  t.is(copied[3], file, '`copy report` still finds the path')
  t.absent(JSON.stringify(s.app.journal.entries()).includes(dir), 'the path is in no journal entry')
  await s.type('clear\r')
  await s.type('copy report\r')
  t.is(copied.length, 4, 'cleared: no report here to copy')
})

test('several terminals are kept between runs, each where it was', async (t) => {
  const dir = path.join(os.tmpdir(), 'bare-rehearsal-two-' + Date.now())
  const file = path.join(dir, 'state.json')
  let s = screen(twoTerminals, { keep: true, state: file })
  s.resize(124, 34)
  await s.type('\x14cd srv\r')
  await s.type('\x14srv\r')
  s = screen(twoTerminals, { keep: true, state: file })
  s.resize(124, 34)
  t.is(s.app.terms[s.app.focus].id, 'server', 'focus is kept')
  t.is(s.app.terms[1].shell.cwd, '/home/you/srv')
  t.absent(s.app.terms[0].shell.busy, 'nothing runs after a restart')
  t.absent(s.f().up, 'and the world says so')
  t.ok(s.app.terms[1].shell.lines.some((l) => text.strip(l).includes('cd srv')))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('a rehearsal is kept between runs, and reset asks first', async (t) => {
  const file = path.join(os.tmpdir(), `bare-rehearsal-test-${os.pid()}-${Date.now()}.json`)
  const { store } = bind(jot)
  t.teardown(() => {
    store.clear(file)
    fs.rmSync(file.replace(/\.json$/, '.journal.jsonl'), { force: true })
  })
  let s = screen(jot, { keep: true, state: file })
  await s.type('jot init\r\r')
  t.ok(fs.existsSync(file))
  s = screen(jot, { keep: true, state: file })
  t.is(s.app.course.step.id, 'add')
  t.ok(s.shown().includes('picked up where you left off'))
  await s.type('\x1b[A')
  t.is(s.app.input, 'jot init', 'with its history')
  await s.type('\x03reset\r')
  t.is(s.app.course.step.id, 'add')
  await s.type('reset yes\r')
  t.is(s.app.course.step.id, 'init')
  t.is(s.app.world.state.notebook, null)
})

test('--fresh starts over with a new journal; without it the journal goes on', async (t) => {
  const file = path.join(os.tmpdir(), `bare-rehearsal-test-${os.pid()}-${Date.now()}-fresh.json`)
  const journal = file.replace(/\.json$/, '.journal.jsonl')
  const { store } = bind(jot)
  t.teardown(() => {
    store.clear(file)
    fs.rmSync(journal, { force: true })
  })
  const lines = () => fs.readFileSync(journal, 'utf8').trim().split('\n').map(JSON.parse)
  let s = screen(jot, { keep: true, state: file })
  await s.type('jot init\r\r')
  s = screen(jot, { keep: true, state: file })
  await s.type('jot add "kept"\r')
  const before = lines()
  t.is(before.filter((e) => e.type === 'start').length, 2, 'a resume adds to the journal')
  s = screen(jot, { keep: true, state: file, fresh: true })
  t.is(s.app.course.step.id, 'init', 'started over')
  const after = lines()
  t.is(after.length, 1, 'a new journal')
  t.is(after[0].type, 'start')
  t.absent(after[0].resumed)
  t.absent(
    after.some((e) => e.type === 'snapshot'),
    'no snapshot: nothing it began part way'
  )
  t.absent(JSON.stringify(s.app.report()).includes('kept'), 'nothing of the run before')
})

test('text keeps colour when it wraps, and fits exactly', (t) => {
  const rows = text.wrap(text.green('abcdef'), 3)
  t.is(rows.length, 2)
  t.is(text.strip(rows[1]), 'def')
  t.ok(rows[1].startsWith('\x1b[32m'), 'the colour opens again')
  t.is(text.width(text.fit('abc', 5)), 5)
  t.is(text.width(text.fit('abcdefg', 5)), 5)
  t.alike(
    text.prose('run `a b c` now', 8).map(text.strip),
    ['run', 'a b c', 'now'],
    'a command is not broken'
  )
})

// ── the journal, notes and reports ──────────────────────────────────────────

const F2 = '\x1bOQ'
const entries = (s, type) => s.app.journal.entries().filter((e) => !type || e.type === type)

// jot, and a command that asks for a password twice and a name
const asking = {
  ...jot,
  programs: {
    ...jot.programs,
    lock: async (args, io) => {
      const a = await io.password('Password: ')
      const b = await io.password('Again: ')
      const name = await io.ask('Name: ')
      io.out(a === b ? 'locked for ' + name : 'they differ')
      return a === b ? 0 : 1
    }
  }
}

test('the journal: each command, how it ended, what it printed, and not what the rehearsal said', async (t) => {
  const s = screen(jot)
  await s.type('jot init\r')
  const [start] = entries(s, 'start')
  t.is(start.resumed, false)
  const [command] = entries(s, 'command')
  t.is(command.line, 'jot init')
  t.is(command.term, 'main')
  t.is(command.step, 'init')
  t.is(command.cwd, '/home/you/notes')
  const [result] = entries(s, 'result')
  t.is(result.n, command.n)
  t.is(result.code, 0)
  t.alike(
    result.out,
    ['✔ Started notebook "notes"'],
    'what jot printed, not the ticks and "step done" the rehearsal printed after it'
  )
  t.ok(entries(s, 'tick').length > 0)
  await s.type('jot nope\r')
  t.not(entries(s, 'result').pop().code, 0, 'a refusal is kept with its code')
  await s.type('hint\r')
  t.ok(entries(s, 'command').pop().word, 'a rehearsal word is marked as one')
  t.alike(entries(s, 'result').pop().out, [], 'and what it says is not kept')
  t.ok(entries(s, 'hint').pop().text)
  await s.type('\r')
  const [step] = entries(s, 'step')
  t.alike([step.from, step.to, step.via], ['init', 'add', 'enter'])
})

test('a password never reaches the journal: the same one has the same stand-in', async (t) => {
  const s = screen(asking)
  await s.type('lock\r')
  await s.type('hunter2\r')
  await s.type('hunter2\r')
  await s.type('ann\r')
  await s.type('lock\r')
  await s.type('hunter2\r')
  await s.type('other\r')
  await s.type('bob\r')
  const asks = entries(s, 'ask')
  t.alike(
    asks.map((e) => [e.label, e.kind, e.answer]),
    [
      ['Password:', 'password', 'secret-1'],
      ['Again:', 'password', 'secret-1'],
      ['Name:', 'ask', 'ann'],
      ['Password:', 'password', 'secret-1'],
      ['Again:', 'password', 'secret-2'],
      ['Name:', 'ask', 'bob']
    ]
  )
  const all = JSON.stringify(s.app.journal.entries())
  t.absent(
    all.includes('hunter2') || all.includes('other') || all.includes('*****'),
    'nor its length'
  )
  t.alike(
    entries(s, 'result').map((e) => e.code),
    [0, 1]
  )
  const again = await replay(s.app.report(), asking)
  t.ok(again.same, 'and a replay with the stand-ins goes the same way')
})

test('F2: a note about the step, kept or dropped, and over an editor too', async (t) => {
  let saved = null
  const w = {
    ...jot,
    editors: {
      'jot.json': {
        open: () => ({
          update: (msg) => (msg.is('ctrl+s') ? 'save' : null),
          view: () => ['THE FORM'],
          value: () => ({ ok: 1 })
        }),
        save: (world, value) => (saved = value)
      }
    }
  }
  const s = screen(w)
  s.resize(80, 24)
  t.ok(s.shown().includes('F2 feedback'), 'the footer says so')
  await s.type('jot init\r')
  await s.type(F2)
  t.ok(s.app.editor && s.app.editor.note)
  t.ok(s.shown().includes('A note about this step'))
  await s.type('the hint was vague')
  await s.type('\x1b[C') // →: the next kind
  await s.type('\x13') // ctrl+s
  t.is(s.app.editor, null)
  const [note] = entries(s, 'feedback')
  t.is(note.kind, 'docs')
  t.is(note.text, 'the hint was vague')
  t.is(note.step, 'init')
  t.alike(note.last, ['jot init'])
  t.ok(s.shown().includes('note kept'))

  await s.type(F2 + 'never mind\x03') // ctrl+c drops it
  t.is(entries(s, 'feedback').length, 1)

  await s.type('vim jot.json\r')
  t.ok(s.shown().includes('THE FORM'))
  await s.type(F2 + 'about the form\x13')
  t.ok(s.shown().includes('THE FORM'), 'the editor is back after the note')
  await s.type('\x13')
  t.alike(saved, { ok: 1 })
  t.absent(s.app.shell.busy, 'and the command that opened it ends')
  t.alike(entries(s, 'edit').pop().value, { ok: 1 })
  t.is(entries(s, 'feedback').length, 2)

  await s.type('feedback stuck: lost at this step\r')
  const last = entries(s, 'feedback').pop()
  t.alike([last.kind, last.text], ['stuck', 'lost at this step'])
  t.is(entries(s, 'command').pop().line, 'feedback', 'the words of a note are in the note only')
})

test('report: one file, with the journal and what it ran on, and no path of yours', async (t) => {
  const dir = path.join(os.tmpdir(), 'bare-rehearsal-report-' + Date.now())
  fs.mkdirSync(dir, { recursive: true })
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  const w = {
    ...jot,
    toolVersion: '1.2.3',
    source: { dir: path.join(__dirname, '..'), package: require('../package.json') }
  }
  const s = screen(w)
  s.resize(200, 30) // wide: a long tmpdir (macOS) would wrap, and not be found
  await s.type('jot init\r')
  await s.type('feedback a note\r')
  await s.type(`report ${dir}/r.json\r`)
  t.ok(s.shown().includes('A report of this rehearsal: 1 commands, 1 note'))
  t.ok(s.shown().includes(dir + '/r.json'), 'it says where')
  const raw = fs.readFileSync(path.join(dir, 'r.json'), 'utf8')
  const r = JSON.parse(raw)
  t.is(r.report, 1)
  t.is(r.about.workshop.id, 'jot-rehearsal')
  t.alike(r.about.tool, { name: 'jot', version: '1.2.3' })
  t.ok(/^sha256:[0-9a-f]{64}$/.test(r.about.fingerprint), 'the fingerprint of its files')
  t.ok(
    r.about.commit === null || /^[0-9a-f]{40}$/.test(r.about.commit),
    'its commit, if a checkout'
  )
  t.ok(/^sha256:/.test(r.about.rehearsal.fingerprint), "and bare-rehearsal's")
  t.is(
    r.about.fingerprint,
    report.fingerprint(path.join(__dirname, '..'), require('../package.json'))
  )
  t.is(r.progress.step, 'init')
  t.ok(r.journal.some((e) => e.type === 'feedback' && e.text === 'a note'))
  t.absent(raw.includes(dir), 'the path typed is not in it')
  t.absent(raw.includes(os.homedir()), 'nor the home folder')
})

test('play and replay: a session played again goes the same way, and a change shows', async (t) => {
  for (const w of [jot, twoTerminals]) {
    const { s, problems } = await play(w)
    t.alike(problems, [], w.id + ' plays through')
    const r = s.app.report()
    const again = await replay(r, w)
    t.ok(again.same, w.id + ' replays the same')
    t.ok(again.journal.filter((e) => e.type === 'command').length > 3)
  }
  const { s } = await play(twoTerminals)
  t.ok(
    entries(s, 'result').some((e) => e.code === null),
    'a server left running is in the journal'
  )
  const r = s.app.report()
  const changed = JSON.parse(JSON.stringify(r))
  const one = changed.journal.find((e) => e.type === 'result' && e.code === 0 && e.out.length)
  one.out = ['not what it printed']
  one.code = 2
  const again = await replay(changed, twoTerminals)
  t.absent(again.same)
  t.absent(again.trace.same)
  t.is(again.outputs.length, 1)
  t.alike(again.outputs[0].expected, ['not what it printed'])
})

test('a session over two runs replays, and one the journal began part way starts from its snapshot', async (t) => {
  const dir = path.join(os.tmpdir(), 'bare-rehearsal-runs-' + Date.now())
  const state = path.join(dir, 'state.json')
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  const first = await play(twoTerminals, {
    until: 'ping',
    screen: screen(twoTerminals, { keep: true, state })
  })
  t.ok(
    first.s.app.terms.some((term) => term.shell.busy),
    'the server runs when they leave'
  )
  await first.s.type('\x04')
  const s = screen(twoTerminals, { keep: true, state })
  t.ok(fs.existsSync(path.join(dir, 'state.journal.jsonl')), 'the journal is beside the state')
  await play(twoTerminals, { screen: s })
  const r = s.app.report()
  t.alike(
    r.journal.filter((e) => e.type === 'start').map((e) => e.resumed),
    [false, true]
  )
  t.ok(r.journal[0].about, 'a run says what it ran on')
  t.is(r.session.runs, 2)
  t.ok((await replay(r, twoTerminals)).same, 'replayed, the server stops where they left')

  // a journal begun on a rehearsal under way: from where it was
  const s1 = screen(jot, { keep: true, state: path.join(dir, 'jot.json') })
  await s1.type('jot init\r\r')
  fs.rmSync(path.join(dir, 'jot.journal.jsonl'))
  const s2 = screen(jot, { keep: true, state: path.join(dir, 'jot.json') })
  const [, snap] = s2.app.journal.entries()
  t.is(snap.type, 'snapshot')
  t.is(snap.course.index, 1)
  t.alike(snap.history, [], 'without what was typed')
  await play(jot, { screen: s2 })
  t.ok((await replay(s2.app.report(), jot)).same)
})

test('with nothing saved, the journal is kept in memory, for a report', async (t) => {
  const s = screen(jot, { keep: false })
  await s.type('jot init\r')
  t.is(s.app.journal.file, null)
  t.is(s.app.report().journal.filter((e) => e.type === 'command').length, 1)
})

test('the digest: each step, stuck points by rule, notes, and a night away is not time on a step', (t) => {
  const at = (min) => new Date(Date.UTC(2026, 0, 1, 9, 0) + min * 60000).toISOString()
  const e = (min, session, type, data = {}) => ({
    t: at(min),
    session,
    step: 'add',
    term: 'main',
    type,
    ...data
  })
  const journal = [
    e(0, 'a', 'start', { resumed: false }),
    e(1, 'a', 'command', { n: 1, line: 'jot ad x' }),
    e(1, 'a', 'result', { n: 1, code: 1, out: ['jot: unknown command ad'] }),
    e(2, 'a', 'command', { n: 2, line: 'jot add' }),
    e(2, 'a', 'result', { n: 2, code: 1, out: ['jot: missing <text>'] }),
    e(3, 'a', 'command', { n: 3, line: 'jot add -x' }),
    e(3, 'a', 'result', { n: 3, code: 1, out: ['jot: unknown flag -x'] }),
    e(4, 'a', 'feedback', {
      kind: 'docs',
      text: 'the help never says\nhow to quote',
      unmet: ['a note']
    }),
    e(600, 'b', 'start', { resumed: true }),
    e(601, 'b', 'command', { n: 1, line: 'jot add "hi"' }),
    e(601, 'b', 'result', { n: 1, code: 0, out: ['added'] })
  ]
  const md = report.digest({
    report: 1,
    created: at(602),
    session: { id: 'a', runs: 2 },
    about: { workshop: { id: 'jot-rehearsal', title: 'jot rehearsal' }, tool: { name: 'jot' } },
    progress: {
      step: 'add',
      index: 1,
      finished: false,
      steps: [{ id: 'add', title: 'Add a note', goals: [] }]
    },
    journal
  })
  t.ok(
    md.includes('| add: Add a note | 5m | 4 | 3 |'),
    'four commands, three refused, five minutes'
  )
  t.ok(md.includes('3 refused commands in a row'))
  t.ok(md.includes('$ jot add -x  → 1'))
  t.ok(md.includes('    jot: unknown flag -x'), 'with what they printed')
  t.ok(md.includes('**docs** at step add (Add a note): the help never says / how to quote'))
  t.absent(md.includes('with nothing typed'), 'the night between runs is no stuck point')
})

// jot, with passwords kept in the world (as a digest): setpw <name>, open <name>
const vault = {
  ...jot,
  programs: {
    ...jot.programs,
    setpw: async (args, io, shell) => {
      const a = await io.password('Password: ')
      const b = await io.password('Again: ')
      if (a !== b) return io.err('they differ') || 1
      const pw = (shell.world.state.pw = shell.world.state.pw || {})
      pw[args[0]] = require('bare-crypto')
        .createHash('sha256')
        .update('salt:' + a)
        .digest('hex')
      return 0
    },
    open: async (args, io, shell) => {
      const a = await io.password('Password: ')
      const pw = shell.world.state.pw || {}
      const ok =
        pw[args[0]] ===
        require('bare-crypto')
          .createHash('sha256')
          .update('salt:' + a)
          .digest('hex')
      io.out(ok ? 'opened' : 'wrong password')
      return ok ? 0 : 1
    }
  }
}

test('stand-ins hold across runs: a password has the same one after a resume, and replays', async (t) => {
  const dir = path.join(os.tmpdir(), 'bare-rehearsal-pw-' + Date.now())
  const state = path.join(dir, 'state.json')
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  let s = screen(vault, { keep: true, state })
  await s.type('setpw a\rAlpha\rAlpha\r')
  await s.type('setpw b\rBravo\rBravo\r')
  await s.type('\x04')
  s = screen(vault, { keep: true, state })
  await s.type('open b\rBravo\r') // the second password, first
  await s.type('open a\rAlpha\r')
  await s.type('open a\rBravo\r')
  const asks = entries(s, 'ask').map((e) => e.answer)
  t.alike(asks, [
    'secret-1',
    'secret-1',
    'secret-2',
    'secret-2',
    'secret-2',
    'secret-1',
    'secret-2'
  ])
  t.alike(
    entries(s, 'result')
      .filter((e) => e.n > 2)
      .map((e) => e.code),
    [0, 0, 1]
  )
  const saved = fs.readFileSync(state, 'utf8')
  t.absent(
    saved.includes('Alpha') || saved.includes('Bravo'),
    'the state keeps digests, not passwords'
  )
  const journal = fs.readFileSync(path.join(dir, 'state.journal.jsonl'), 'utf8')
  t.absent(journal.includes('Alpha') || journal.includes('Bravo'))
  t.absent(journal.includes(JSON.parse(saved).secrets.salt), 'nor the salt of the stand-ins')
  t.ok((await replay(s.app.report(), vault)).same, 'replayed, each opens or not as it did')
})

test('a snapshot has the world only as the workshop shares it', async (t) => {
  const dir = path.join(os.tmpdir(), 'bare-rehearsal-share-' + Date.now())
  const state = path.join(dir, 'state.json')
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { shareState, ...unshared } = vault // jot's shareState, left out
  t.ok(shareState)
  let s = screen(unshared, { keep: true, state })
  await s.type('setpw a\rAlpha\rAlpha\r')
  await s.type('\x04')
  fs.rmSync(path.join(dir, 'state.journal.jsonl'))
  s = screen(unshared, { keep: true, state })
  const snap = entries(s, 'snapshot')[0]
  t.is(snap.world, null, 'without shareState, no world')
  t.absent('secrets' in snap)
  const r = await replay(s.app.report(), unshared)
  t.ok(
    r.problems.some((p) => p.includes('shareState')),
    'and replay says it cannot start there'
  )
})

test('a path typed after report is kept nowhere, wherever report is in the line', async (t) => {
  const dir = path.join(os.tmpdir(), 'bare-rehearsal-scrub-' + Date.now())
  fs.mkdirSync(dir, { recursive: true })
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  const s = screen(jot)
  s.resize(200, 30) // wide: a long tmpdir (macOS) would wrap, and not be found
  await s.type(`jot init; report ${dir}/r.json\r`)
  t.ok(fs.existsSync(path.join(dir, 'r.json')))
  t.ok(s.shown().includes(dir), 'it is said on screen')
  t.is(entries(s, 'command').pop().line, 'jot init; report')
  t.absent(
    JSON.stringify(s.app.journal.entries()).includes(dir),
    'not in the journal, nor its output'
  )
  await s.type('echo hi && feedback idea: say where it goes\r')
  t.is(entries(s, 'command').pop().line, 'echo hi && feedback')
})

test('the footer keeps F2 and leaving at 80 columns, and gives up the rest first', (t) => {
  const w = { ...jot, side: { word: 'links', rows: () => [], show: () => false } }
  const s = screen(w)
  for (const [width, has] of [
    [80, ['hint', 'help', 'F2 feedback', 'ctrl+d leave']],
    [50, ['hint', 'help']]
  ]) {
    s.resize(width, 24)
    const foot = s.shown().split('\n').pop()
    for (const word of has) t.ok(foot.includes(word), `${width}: ${word}`)
    t.ok(text.width(foot) <= width)
  }
  s.resize(140, 24)
  t.ok(s.shown().split('\n').pop().includes('pgup scroll'), 'with room, all of it')
})

test('replay until a moment: the screen as the learner had it, for a test to go on from', async (t) => {
  const s = screen(jot)
  await s.type('jot init\r\r')
  await s.type('jot add\r')
  await s.type('feedback stuck: what does add want\r')
  await s.type('jot add "hi"\r')
  const r = s.app.report()
  const res = await replay(r, jot, { until: (e) => e.type === 'feedback' })
  t.ok(res.same, 'the same up to there')
  const app = res.screen.app
  t.is(app.course.step.id, 'add')
  t.is(
    app.journal
      .entries()
      .filter((e) => e.type === 'command')
      .pop().line,
    'jot add'
  )
  await res.screen.type('jot add "hi"\r')
  t.is(
    res.screen.app.journal
      .entries()
      .filter((e) => e.type === 'result')
      .pop().code,
    0
  )
})

test('panel: the step as drawn, not what a command printed, not a side panel', async (t) => {
  const side = {
    word: 'pad',
    help: 'a side panel',
    width: 30,
    minWidth: 100,
    rows: () => ['THE SIDE PANEL']
  }
  const s = screen({ ...jot, side })
  s.resize(124, 34)
  await s.type('jot init\r')
  const panel = s.panel()
  t.ok(panel.includes(jot.steps[0].title), 'the title')
  t.ok(panel.includes('✔'), 'the goals, ticked')
  t.ok(s.shown().includes('THE SIDE PANEL'))
  t.absent(panel.includes('THE SIDE PANEL'), 'not the side panel')
  t.ok(s.shown().includes('$ jot init'))
  t.absent(panel.includes('jot init'), 'not the terminal')
  const small = screen(jot)
  small.resize(40, 10)
  t.ok(
    small.panel().includes('task shows all of it'),
    'only what fits: a short screen cuts the text'
  )
  t.absent(small.panel().includes('start one'))
})

test('replay says so when the report is for another workshop', async (t) => {
  const { s } = await play(jot)
  const res = await replay(s.app.report(), twoTerminals)
  t.absent(res.same)
  t.is(res.problems[0], `the report is for the workshop "${jot.id}", and this is "two-terminals"`)
  const bare = await replay(s.app.journal.entries(), jot)
  t.ok(bare.same, 'a journal alone has no workshop to compare')
})

test('the command line prints no colour into a pipe', (t) => {
  const { spawnSync } = require('bare-subprocess')
  const bin = path.join(__dirname, '..', 'bin.js')
  const run = (...args) =>
    spawnSync(Bare.argv[0], [bin, ...args], { cwd: path.join(__dirname, '..') }).stdout.toString()
  const out = run('check', 'examples/jot/workshop.js')
  t.ok(out.includes('✔ jot'), out)
  t.absent(out.includes('\x1b['), 'no escape codes')
})

test('a session in real time replays at full speed: ctrl+c in a pause, enter when waited for', async (t) => {
  const timed = {
    ...jot,
    programs: {
      ...jot.programs,
      slow: async (args, io, shell) => {
        for (let i = 1; i <= 3; i++) {
          await io.sleep(1000)
          io.out('part ' + i)
          shell.world.state.parts = i
        }
        return 0
      },
      launch: async (args, io, shell) => {
        await io.enter('Waiting for the others (enter when they are)')
        io.out('launched')
        shell.world.state.launched = true
        return 0
      }
    }
  }
  const dir = path.join(os.tmpdir(), 'bare-rehearsal-timed-' + Date.now())
  fs.mkdirSync(dir, { recursive: true })
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))
  const s = screen(timed, { speed: 0.05 }) // a pause of 1000 is 50 ms
  await s.type('slow\r')
  await new Promise((resolve) => setTimeout(resolve, 75)) // in the second pause
  await s.type('\x03')
  const stopped = entries(s, 'result').pop()
  t.is(stopped.code, 130)
  t.alike(stopped.out, ['part 1', '^C'])
  t.alike([entries(s, 'interrupt')[0].during, entries(s, 'interrupt')[0].sleep], ['sleep', 2])
  await s.type('launch\r')
  t.is(s.app.shell.pending.kind, 'enter')
  await s.type('\r')
  t.is(entries(s, 'enter').length, 1)
  await s.type(`jot init; report ${dir}/r.json\r`)
  fs.rmSync(path.join(dir, 'r.json'))

  const again = await replay(s.app.report(), timed)
  t.ok(
    again.same,
    'the same, at full speed: ' + JSON.stringify([again.trace, again.outputs, again.problems])
  )
  t.is(again.screen.app.world.state.parts, 1, 'stopped where they stopped it')
  t.ok(again.screen.app.world.state.launched)
  t.absent(fs.existsSync(path.join(dir, 'r.json')), 'and a replay writes no report')
})
