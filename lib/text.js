const { style } = require('bare-tui')

// Fitting text to a terminal: widths in cells, and wrapping that keeps colour.

const SGR = /\x1b\[[0-9;]*m/y
const RESET = '\x1b[0m'

const sgr = (code, off) => (s) => `\x1b[${code}m${s}\x1b[${off}m`
const bold = sgr(1, 22)
const dim = sgr(2, 22)
const reverse = sgr(7, 27)
const underline = sgr(4, 24)
const red = sgr(31, 39)
const green = sgr(32, 39)
const yellow = sgr(33, 39)
const cyan = sgr(36, 39)
const gray = sgr(90, 39)

const tick = green('✔')
const cross = red('✖')

function cell(ch) {
  const cp = ch.codePointAt(0)
  return cp < 0x7f ? 1 : style.width(ch)
}

function width(text) {
  return style.width(text)
}

// Break one line into rows of at most `w` cells. Colour that is on when a row
// ends is closed there and opened again on the next.
function wrap(line, w) {
  if (w < 1) return [line]
  const rows = []
  let row = ''
  let used = 0
  let active = [] // the SGR sequences in force
  let i = 0
  while (i < line.length) {
    if (line[i] === '\x1b') {
      SGR.lastIndex = i
      const m = SGR.exec(line)
      if (m) {
        row += m[0]
        if (m[0] === RESET || m[0] === '\x1b[m') active = []
        else active.push(m[0])
        i = SGR.lastIndex
        continue
      }
    }
    const ch = String.fromCodePoint(line.codePointAt(i))
    const cw = cell(ch)
    if (used + cw > w && used > 0) {
      rows.push(active.length ? row + RESET : row)
      row = active.join('')
      used = 0
    }
    row += ch
    used += cw
    i += ch.length
  }
  rows.push(row)
  return rows
}

// Wrap prose at spaces. Plain text in, plain rows out.
function words(text, w) {
  const rows = []
  for (const para of String(text).split('\n')) {
    let row = ''
    for (const word of para.split(' ')) {
      if (row === '') row = word
      else if (width(row) + 1 + width(word) <= w) row += ' ' + word
      else {
        rows.push(row)
        row = word
      }
      // a word longer than the line: break it where it must
      while (width(row) > w) {
        const [head, ...rest] = wrap(row, w)
        rows.push(head)
        row = rest.join('')
      }
    }
    rows.push(row)
  }
  return rows
}

// Prose with `commands` in it: wrapped at spaces, the commands in bold and
// never broken across rows.
function prose(text, w) {
  const held = String(text).replace(
    /`([^`]+)`/g,
    (m, code) => '`' + code.replace(/ /g, '\u00a0') + '`'
  )
  return words(held, w).map((row) =>
    row.replace(/`([^`]+)`/g, (m, code) => bold(code)).replace(/\u00a0/g, ' ')
  )
}

// Exactly `w` cells: cut, or padded with spaces.
function fit(line, w) {
  const lw = width(line)
  if (lw > w) return style.truncate(line, w)
  return line + ' '.repeat(w - lw)
}

// A long key, shortened for a table: the ends are what the eye matches on.
function short(key, head = 6, tail = 4) {
  if (key.length <= head + tail + 1) return key
  return key.slice(0, head) + '…' + (tail > 0 ? key.slice(-tail) : '')
}

// Is this key press something to type? (Not a control key, not alt+x.)
function printable(msg) {
  const s = msg.sequence
  // eslint-disable-next-line no-control-regex
  return (
    !msg.ctrl && !msg.meta && typeof s === 'string' && s.length > 0 && !/[\x00-\x1f\x7f]/.test(s)
  )
}

module.exports = {
  wrap,
  words,
  prose,
  fit,
  width,
  short,
  printable,
  strip: style.stripAnsi,
  bold,
  dim,
  reverse,
  underline,
  red,
  green,
  yellow,
  cyan,
  gray,
  tick,
  cross
}
