const os = require('bare-os')
const env = require('bare-env')
const { spawn } = require('bare-subprocess')

// Putting text on the system clipboard, so a key on screen can be pasted
// elsewhere: the learner's notes, a chat, a real terminal.
//
// Two ways, both tried: OSC 52, an escape sequence most terminals take as
// "set the clipboard" (kitty, wezterm, alacritty, foot, Windows Terminal,
// iTerm2 when allowed; it works over ssh too), and the platform's own tool
// (pbcopy, wl-copy, xclip, xsel), for terminals that ignore OSC 52.
//
//   copy(text, { output }) → Promise<'wl-copy' | … | 'terminal'>
//
// `output` is the terminal's stream (bare-tui's program.output). What it
// resolves with says what took it: a tool's name, or 'terminal' when only
// OSC 52 was sent (and whether the terminal honoured it cannot be known).

function tools(platform = os.platform(), vars = env) {
  if (platform === 'darwin') return [['pbcopy', []]]
  if (platform === 'win32') return [['clip', []]]
  const list = []
  if (vars.WAYLAND_DISPLAY) list.push(['wl-copy', []])
  if (vars.DISPLAY) {
    list.push(['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']])
  }
  return list
}

async function copy(text, { output = null, programs = tools() } = {}) {
  if (output) output.write(osc52(text))
  for (const [name, args] of programs) {
    if (await run(name, args, text)) return name
  }
  return 'terminal'
}

// → true if the tool took it (exit 0, or still running after a second, as
// wl-copy and xclip stay to serve the clipboard)
function run(name, args, text) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(name, args, { stdio: ['pipe', 'ignore', 'ignore'] })
    } catch {
      return resolve(false) // not installed
    }
    const timer = setTimeout(() => resolve(true), 1000)
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve(code === 0)
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve(false)
    })
    child.stdin.end(text)
  })
}

function osc52(text) {
  return '\x1b]52;c;' + base64(utf8(text)) + '\x07'
}

function utf8(text) {
  const bytes = []
  for (const ch of text) {
    const c = ch.codePointAt(0)
    if (c < 0x80) bytes.push(c)
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    else {
      bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    }
  }
  return bytes
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function base64(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '='
    out += i + 2 < bytes.length ? B64[n & 63] : '='
  }
  return out
}

// The word to copy at a place in a line of text: a key, a link, a path. Null
// for short words (a click there only picks the terminal).
function wordAt(text, at, min = 12) {
  const stop = /[\s`'"()<>[\]{},;|]/
  if (at < 0 || at >= text.length || stop.test(text[at])) return null
  let start = at
  let end = at
  while (start > 0 && !stop.test(text[start - 1])) start--
  while (end < text.length && !stop.test(text[end])) end++
  const word = text.slice(start, end).replace(/[.,:;!?]+$/, '')
  return word.length >= min ? word : null
}

// The last key-like value in some lines: a run of 20 or more letters and
// digits, with a scheme or path around it if it has one (pear://…).
function lastValue(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const words = lines[i].split(/[\s`'"()<>[\]{},;|]+/).reverse()
    for (const raw of words) {
      const word = raw.replace(/[.,:;!?]+$/, '')
      if (/[A-Za-z0-9]{20,}/.test(word)) return word
    }
  }
  return null
}

module.exports = { copy, tools, osc52, base64, utf8, wordAt, lastValue }
