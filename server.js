// -----------------------------------------------------------------------------
// Vocabulary: the LOBBY is the list of players who've joined -- each row a
// {name, device} pair, bound once, at join time, by the device's owner. (The
// DEVICE is a uuid the browser mints once and keeps in localStorage.) A DEAL
// is the frozen snapshot taken when someone presses start: (game number,
// location, mole, the lobby rows at that instant). The lobby freezes
// entirely at the deal -- no joins, no removals, until the next world -- so
// once dealt, the lobby IS the deal. A SEAT is a 1-based position in the
// deal; a ROW is a position in the lobby, addressed by its RID (row id), a
// stable server-minted integer, so pruning can never hit the wrong player
// via a stale index. A player's role is a pure function
// of (game, seat), so refreshing is always harmless. Roles are secret; the
// lobby is public. There is no rebinding gesture: /state carries only the
// requesting device's own role.
//
// The game ends with the reveal ceremony, whose result -- the FINALE, the
// table of who was what -- is ephemeral: each dealt player's device gets it
// exactly once, everyone else sees a virgin server, and the next join
// resets the world for real. There is no new-game gesture; you refresh and
// rejoin. One deal per world, ever.

// A CONTEXT is a tag for locations that only make sense to some players.
// Each lobby row privately carries the boxes checked when it joined; a
// location is eligible only when every one of its contexts has a claimant.
const ll = require('./data/locations.js') // ll.lh is list of location hashes
const CONTEXTS = new Set(ll.lh.flatMap(h => h.contexts ?? []))
let lobby = []   // {name, device, rid} rows in join order
let ridseq = 0   // rids are minted from this counter, never reused
let gam = 0      // game number
let loc = null   // location hash (fields are "location" (str) and "roles" (arr)
let spy = -1     // seat of the mole, 1 to dealt.length inclusive
let dealt = []   // frozen copy of the lobby rows at the moment of the deal
let readyset = new Set()  // seats that pressed role-reveal for this deal
let collected = new Set() // devices that already got their one finale look

// What a fresh server says; also the post-finale illusion (see /state)
const VIRGIN = { g: 0, lobby: [], you: null, revealed: false, role: null }

// Throw the spent world away: back to the fresh-deploy state, no history.
// (ridseq keeps counting; rids are never reused.)
function reset() {
  lobby = []
  dealt = []
  readyset = new Set()
  collected = new Set()
  gam = 0
  loc = null
  spy = -1
}

// The reveal ceremony: once every dealt player has pressed role-reveal, the
// roles go public (and the mole finally gets the location). Until then the
// secrets simply never leave the server -- nothing client-side to unblur.
// If someone wanders off mid-ceremony, force-reveal is the break-glass move.
function revealed() {
  return dealt.length > 0 && readyset.size === dealt.length
}

var express = require('express')
var app = express()
app.use(express.json())

app.set('trust proxy', true)

app.use(express.static('pub'))

// Anti-postel assert: bad input crashes the request (Express 5 turns a
// throw into a 500) rather than getting silently fixed up. Refusals are
// CODES plus optional args, never user-visible English: the refusalCopy
// table in pub/stringles.js turns them into copy client-side.
function assert(claim, code, args) {
  if (!claim) { throw Object.assign(new Error(code), { code, args }) }
}

function checkdevice(device) {
  assert(typeof device === 'string' && device.length > 0, 'nodevice')
}

// This device's seat in the deal, or null if it wasn't dealt in
function seatof(device) {
  const i = dealt.findIndex(p => p.device === device)
  return i === -1 ? null : i+1
}

// Pick the role for seat i from array ra, assuming they're not the mole
function pickrole(ra, i) {
  // if the roles are A, B, C and spy is #2 then 3rd player should get role B:
  if (i > spy) { i -= 1 }
  return ra[Math.min(ra.length-1, i-1)] // repeat the last one when we run out
}

// The role JSON for the given seat: a pure function of (game, seat, revealed).
// The mole's location stays hidden until the reveal ceremony completes.
function roleof(seat) {
  let x = { g: gam, i: seat, n: dealt.length }
  x.role = seat === spy ? "mole" : pickrole(loc.roles, seat)
  x.loc = seat === spy && !revealed() ? "That's what you have to find out!"
                                      : loc.location
  return x
}

// GET the shared state: the lobby names, which row (if any) is yours, each
// row's seat in the current deal and reveal-readiness, plus your own role.
// Rival devices' uuids never leave the server, and once the ceremony
// completes the finale goes out only to the dealt devices' CURRENT page
// views: polls within a page view re-serve it stably (reads must be
// repeatable -- a gesture's sync can race the poll), and a page LOAD
// (fresh=1, sent only by the first sync after load) expires that device's
// look. Everyone and everything else gets the virgin shape, as if the
// server were freshly deployed. So a reload always lands on the join
// screen, and nobody who could still join ever sees roles, names, or any
// hint a game happened.
app.get('/state', (req, resp) => {
  const device = req.query.device
  checkdevice(device)
  const yourseat = seatof(device)
  if (revealed() && req.query.fresh === '1') { collected.add(device) }
  if (revealed() && (yourseat === null || collected.has(device))) {
    return resp.json(VIRGIN)
  }
  const i = lobby.findIndex(p => p.device === device)
  // Once dealt, the lobby IS the deal (no joins, no removals until the
  // next world), so row j speaks for seat j+1 and rows don't carry seats
  resp.json({ g: gam,
              lobby: lobby.map((p, j) => {
                const row = { name: p.name, rid: p.rid,
                              ready: readyset.has(j+1) }
                if (revealed()) {
                  row.role = roleof(j+1).role
                  row.mole = j+1 === spy
                }
                return row
              }),
              you: i === -1 ? null : i+1,
              revealed: revealed(),
              role: yourseat === null ? null : roleof(yourseat) })
})

// POST your own name to take a row in the lobby. The name<->device binding
// happens here and only here.
app.post('/join', (req, resp) => {
  const { name, device, contexts } = req.body
  checkdevice(device)
  assert(Array.isArray(contexts), 'badcontexts')
  assert(contexts.every(c => typeof c === 'string' && CONTEXTS.has(c)),
         'badcontexts')
  assert(contexts.length === new Set(contexts).size, 'badcontexts')
  // A join after the reveal is the next cohort forming: the spent world is
  // discarded entirely -- no history survives a finale
  if (revealed()) { reset() }
  assert(gam === 0, 'gameinprogress')
  assert(typeof name === 'string' && name.length > 0, 'badname')
  assert(name === name.trim(), 'paddedname')
  assert(name.length <= 20, 'longname')
  assert(!lobby.some(p => p.name === name), 'nametaken', { name })
  assert(!lobby.some(p => p.device === device), 'alreadyjoined')
  assert(lobby.length < 12, 'lobbyfull')
  ridseq += 1
  lobby.push({ name, device, rid: ridseq, contexts })
  console.log(`lobby: ${name} joined (${lobby.length} present)`)
  resp.json(null)
})

// POST a rid to prune that row from the lobby. Public, like the lobby
// itself: any device may remove any row (it's how a phone that lost its
// uuid clears its own ghost). Only before the deal, though: once the game
// starts the lobby freezes until the next world.
app.post('/remove', (req, resp) => {
  const rid = req.body.rid
  assert(gam === 0, 'lobbyfrozen')
  const i = lobby.findIndex(p => p.rid === rid)
  assert(i !== -1, 'norow', { rid })
  const gone = lobby.splice(i, 1)[0]
  console.log(`lobby: ${gone.name} removed (${lobby.length} present)`)
  resp.json(null)
})

// POST from a dealt-in device to announce readiness for the role-reveal
app.post('/reveal', (req, resp) => {
  const device = req.body.device
  checkdevice(device)
  const seat = seatof(device)
  assert(seat !== null, 'notdealt')
  assert(!readyset.has(seat), 'alreadyready')
  readyset.add(seat)
  console.log(
    `game ${gam}: seat ${seat} ready to reveal ` +
    `(${readyset.size}/${dealt.length})`)
  resp.json(null)
})

// POST from a dealt-in device to take back its role-reveal press -- a
// change of heart is fine any time up until the actual reveal
app.post('/unreveal', (req, resp) => {
  const device = req.body.device
  checkdevice(device)
  const seat = seatof(device)
  assert(seat !== null, 'notdealt')
  assert(!revealed(), 'toolate')
  assert(readyset.has(seat), 'nopress')
  readyset.delete(seat)
  console.log(`game ${gam}: seat ${seat} had a change of heart `
            + `(${readyset.size}/${dealt.length})`)
  resp.json(null)
})

// POST from ANY device to end the game NOW: every outstanding press counts
// as pressed, so the finale goes out with everyone's role exposed, the
// wanderer's included. The break-glass move for when someone -- or
// everyone -- wanders off mid-game: whoever remains in the room, dealt in
// or not, must be able to clear the table, else one wanderer bricks the
// world for eternity. A spoiler if pressed prematurely (the instructions
// say as much); the confirm dialog and the honor system are the only
// guards, same as everything else here.
app.post('/forcereveal', (req, resp) => {
  const device = req.body.device
  checkdevice(device)
  assert(gam > 0, 'nogame')
  assert(!revealed(), 'alreadyrevealed')
  readyset = new Set(dealt.map(p => seatof(p.device)))
  console.log(`game ${gam}: FORCE-REVEAL`)
  resp.json(null)
})

// POST from any joined device to deal a new game to the current lobby
app.post('/start', (req, resp) => {
  const device = req.body.device
  checkdevice(device)
  assert(lobby.some(p => p.device === device), 'notjoined')
  assert(gam === 0, 'onedeal') // one deal per world; rejoin after the reveal
  dealt = lobby.slice() // rows are never mutated, so a shallow copy freezes them
  gam += 1 // the one and only deal of this world
  spy = Math.floor(Math.random() * dealt.length)+1 // pick the mole!
  const contexts = new Set(dealt.flatMap(p => p.contexts))
  const locations = ll.lh.filter(h =>
    (h.contexts ?? []).every(c => contexts.has(c)))
  loc = locations[Math.floor(Math.random() * locations.length)] // random location
  console.log('-'.repeat(80))
  console.log(`NEW GAME ${gam} @ ${loc.location} of ${locations.length} locations`)
  resp.json(null)
})

// Refusals travel to the client as {code, ...args} JSON so the alert can
// name the actual cause (a duplicate name is not a "race condition"). No
// user-visible English leaves this server: pub/stringles.js owns the copy.
// A codeless error is a true bug; it ships no code and the client shows
// its fallback copy.
app.use((err, req, resp, next) => {
  console.error(err.code === undefined ? err : err.code)
  resp.status(500).json({ code: err.code, ...err.args })
})

module.exports = app // so the quals can spin this up on an ephemeral port

if (require.main === module) {
  var listener = app.listen(process.env.PORT, () => {
    console.log('Molecall app is listening on port ' + listener.address().port)
  })
}

// -----------------------------------------------------------------------------
// testing/debugging stuff below
// -----------------------------------------------------------------------------

// shorten user-agent string; this is just for debugging/logging
function shag(s) {
  if (s === 'Mozilla/5.0 (X11; CrOS x86_64 11021.56.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.76 Safari/537.36') {
    return 'white chromebook'
  } else if (s === 'Mozilla/5.0 (Linux; Android 11; Pixel 2) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.185 Mobile Safari/537.36') {
    return 'danny old phone'
  } else if (s === 'Mozilla/5.0 (iPhone; CPU iPhone OS 12_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/70.0.3538.75 Mobile/15E148 Safari/605.1') {
    return 'faire old phone'
  } else if (s === 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/85.0.4183.121 Safari/537.36') {
    return 'danny laptop chrome'
  } else if (s === 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.13; rv:63.0) Gecko/20100101 Firefox/63.0') {
    return 'danny old laptop firefox'
  } else if (s === 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1.1 Safari/605.1.15') {
    return 'danny old laptop safari'
  } else if (s === 'Mozilla/5.0 (X11; CrOS aarch64 15117.111.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/107.0.0.0 Safari/537.36') { 
    return 'camel chromebook'
  } else if (s === 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/107.0.0.0 Safari/537.36') {
    return 'danny laptop chrome'
  }
  const n = s.length
  return s
  //return s.substring(0,20) + ' ... ' + s.substring(n-20, n)
}

/* NO LONGER TRUE:
we're doing this seemingly fragile thing that's surprisingly robust so far
where we use nothing but the user-agent string to tell users apart. so if you're
playing this and two people have identical user-agent strings (and if they 
happen to click refresh one after the other) then the second one to refresh will 
get shown the previous person's role. we haven't seen this happen so far despite 
people playing with similar phones. 
it turned out we couldn't just go by GET requests because one person's iPhone
was doing a GET twice in a row for some reason.

oh and the actually fragile thing here is that 2 separate groups of people can't
play this at the same time. which isn't normally an issue but might be if, say, 
I told people about it on the internet.
*/
