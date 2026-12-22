const t = require('./text')

// The note a learner writes about the step in hand (F2): what kind of note,
// and what they have to say. A form in the editor's shape (lib/app.js): it
// takes keys with update(msg) → 'save' | 'cancel' | null, draws with
// view(width, height), and value() is the note.

const KINDS = [
  ['stuck', 'I am stuck'],
  ['docs', 'the docs or the step text miss something'],
  ['hint', 'a hint did not help'],
  ['bug', 'the rehearsal did something wrong'],
  ['idea', 'an idea'],
  ['other', 'something else']
]

class Feedback {
  // context: { step: title, unmet: [goal label] }
  constructor(context = {}) {
    this.context = context
    this.kind = 0
    this.lines = ['']
  }

  get text() {
    return this.lines.join('\n').trim()
  }

  update(msg) {
    if (msg.name === 'escape' || msg.is('ctrl+c')) return 'cancel'
    if (msg.is('ctrl+s')) return this.text ? 'save' : null
    if (msg.is('left') || msg.is('shift+tab')) {
      this.kind = (this.kind + KINDS.length - 1) % KINDS.length
    } else if (msg.is('right') || msg.is('tab')) this.kind = (this.kind + 1) % KINDS.length
    else if (msg.is('enter')) this.lines.push('')
    else if (msg.is('backspace')) {
      const last = this.lines.length - 1
      if (this.lines[last] === '' && last > 0) this.lines.pop()
      else this.lines[last] = this.lines[last].slice(0, -1)
    } else if (t.printable(msg)) this.lines[this.lines.length - 1] += msg.sequence
    return null
  }

  value() {
    return { kind: KINDS[this.kind][0], text: this.text }
  }

  view(w, h) {
    const rows = []
    const width = Math.max(20, w - 4)
    rows.push(t.bold(' A note about this step') + t.dim(' · for the workshop authors'))
    rows.push(t.dim(' step: ') + (this.context.step || ''))
    for (const goal of (this.context.unmet || []).slice(0, 3)) {
      rows.push(t.dim(' still to do: ') + goal)
    }
    rows.push('')
    rows.push(
      ' ' +
        KINDS.map(([name], i) =>
          i === this.kind ? t.reverse(' ' + name + ' ') : ' ' + name + ' '
        ).join(' ')
    )
    rows.push(t.dim('   ' + KINDS[this.kind][1]))
    rows.push('')
    const text = []
    this.lines.forEach((line, i) => {
      const wrapped = line ? t.wrap(line, width) : ['']
      wrapped.forEach((row, j) => {
        const last = i === this.lines.length - 1 && j === wrapped.length - 1
        text.push(' ' + row + (last ? t.reverse(' ') : ''))
      })
    })
    if (!this.text) {
      text[0] =
        ' ' + t.reverse(' ') + t.dim('why you are stuck, what is missing, what would have helped')
    }
    const room = Math.max(1, h - rows.length - 2)
    rows.push(...text.slice(-room))
    while (rows.length < h - 1) rows.push('')
    rows.push(t.dim(' ←/→ kind · enter new line · ctrl+s keep the note · esc drop it'))
    return rows.slice(0, h)
  }
}

module.exports = { Feedback, KINDS }
