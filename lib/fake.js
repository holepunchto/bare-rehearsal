// Made-up values that look like the real thing, and come out the same every
// time for the same input, so a rehearsal can be saved, resumed and tested.

const Z32 = 'ybndrfg8ejkmcpqxot1uwisza345h769'

// FNV-1a, 32 bit.
function hash(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

// mulberry32
function random(seed) {
  let a = seed >>> 0
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }
}

// `length` z-base-32 characters derived from `text`.
function z32(text, length) {
  const next = random(hash(text))
  let out = ''
  for (let i = 0; i < length; i++) out += Z32[next() % 32]
  return out
}

// A 32-byte key as pear prints it: 52 characters, the last one carrying a
// single bit.
function key(text) {
  const body = z32(text, 51)
  return body + (hash(text + '/') % 2 ? 'o' : 'y')
}

function isZ32(text) {
  if (typeof text !== 'string' || text.length === 0) return false
  for (const c of text) if (!Z32.includes(c)) return false
  return true
}

function isKey(text) {
  return isZ32(text) && text.length === 52
}

module.exports = { key, z32, hash, isZ32, isKey, Z32 }
