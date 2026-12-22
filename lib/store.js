const fs = require('bare-fs')
const os = require('bare-os')
const path = require('bare-path')

// Where a rehearsal is kept between runs: one JSON file, by default
// ~/.<workshop id>/state.json.
//
// Never keep a secret the learner typed (a password) in the world's state: it
// is written here in the clear. Keep a salted digest if a check needs it.

function store(id, version = 1) {
  function file(given) {
    if (given) return path.resolve(given)
    return path.join(os.homedir(), '.' + id, 'state.json')
  }

  // → the saved rehearsal, or null if there is none that this version can read.
  function load(where) {
    try {
      const saved = JSON.parse(fs.readFileSync(file(where), 'utf8'))
      return saved && saved.v === version ? saved : null
    } catch {
      return null
    }
  }

  // Written to a neighbour and renamed, so a crash never leaves half a file.
  function save(where, snapshot) {
    const target = file(where)
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target + '.tmp', JSON.stringify({ v: version, ...snapshot }))
      fs.renameSync(target + '.tmp', target)
      return true
    } catch {
      return false
    }
  }

  function clear(where) {
    try {
      fs.unlinkSync(file(where))
    } catch {}
  }

  return { file, load, save, clear, VERSION: version }
}

module.exports = { store }
