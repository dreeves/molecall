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
// lobby is public. There is no rebinding gesture: /api/state carries only
// the requesting device's own role.
//
// The game ends with the reveal ceremony, whose result -- the FINALE, the
// table of who was what -- is ephemeral: each dealt player's device gets it
// exactly once, everyone else sees a virgin server, and the next join
// resets the world for real. There is no new-game gesture; you refresh and
// rejoin. One deal per world, ever.
//
// And there are many WORLDS at once: a SLUG -- the path segment in
// molecall.com/slug, riding as the "slug" field of every API request --
// names one, and each world runs its own lobby, deal, and finale,
// independent of every other. The bare domain redirects to /main.

// A CONTEXT is a tag for locations that only make sense to some players.
// Each lobby row privately carries its player's checked boxes -- sent at
// join time and replaceable until the deal, which is when the location
// draw reads them; a location is eligible only when every one of its
// contexts has a claimant.
const ll = require('./data/locations.js') // ll.lh is list of location hashes
const path = require('node:path')
const CONTEXTS = new Set(ll.lh.flatMap(h => h.contexts ?? []))
let ridseq = 0   // rids are minted from this counter, never reused --
                 // one sequence shared by every world

// A legal slug: letters, digits, hyphens, underscores. No dots, so a slug
// can never name one of pub/'s static files; slashes can't arrive at all,
// since a slug is a single path segment.
const SLUGRE = /^[A-Za-z0-9_-]+$/

// One world's entire mutable state, fresh-deploy flavor
function blankworld() {
  return {
    lobby: [],  // {name, device, rid, contexts} rows in join order
    gam: 0,     // game number
    loc: null,  // location hash (fields are "location" (str) and "roles" (arr)
    spy: -1,    // seat of the mole, 1 to dealt.length inclusive
    dealt: [],  // frozen copy of the lobby rows at the moment of the deal
    readyset: new Set(),  // seats that pressed role-reveal for this deal
    collected: new Set(), // devices that already got their one finale look
    aborter: null, // who force-revealed this game, if anyone: {name} for a
                   // dealt player, {blurb} (device self-description) else
  }
}

const worlds = new Map() // slug -> world

// The world an API request names, minted on first mention: a never-seen
// slug and a fresh world answer identically, so get-or-create adds no case
function worldof(slug) {
  assert(typeof slug === 'string' && SLUGRE.test(slug), 'badslug', { slug })
  if (!worlds.has(slug)) { worlds.set(slug, blankworld()) }
  return worlds.get(slug)
}

// What a fresh server says; also the post-finale illusion (see /api/state)
const VIRGIN = { g: 0, lobby: [], you: null, revealed: false, role: null,
                 aborter: null }

// Throw the spent world away: back to the fresh-deploy state, no history.
// (ridseq keeps counting; rids are never reused.)
function reset(w) { Object.assign(w, blankworld()) }

// The reveal ceremony: once every dealt player has pressed role-reveal, the
// roles go public (and the mole finally gets the location). Until then the
// secrets simply never leave the server -- nothing client-side to unblur.
// If someone wanders off mid-ceremony, force-reveal is the break-glass move.
function revealed(w) {
  return w.dealt.length > 0 && w.readyset.size === w.dealt.length
}

var express = require('express')
var app = express()
app.use(express.json())

app.set('trust proxy', true)

// index:false so the bare domain falls through to the redirect below; the
// game page is served per-world by the /:slug route at the bottom
app.use(express.static('pub', { index: false }))

// The front door: the bare domain is just the "main" world
app.get('/', (req, resp) => resp.redirect('/main'))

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

// Context claims arrive as an array of distinct known tags, or the
// request dies
function checkcontexts(contexts) {
  assert(Array.isArray(contexts), 'badcontexts')
  assert(contexts.every(c => typeof c === 'string' && CONTEXTS.has(c)),
         'badcontexts')
  assert(contexts.length === new Set(contexts).size, 'badcontexts')
}

// This device's seat in the world's deal, or null if it wasn't dealt in
function seatof(w, device) {
  const i = w.dealt.findIndex(p => p.device === device)
  return i === -1 ? null : i+1
}

// Pick the role for seat i from array ra, assuming they're not the mole
// (who sits at seat spy)
function pickrole(ra, i, spy) {
  // if the roles are A, B, C and spy is #2 then 3rd player should get role B:
  if (i > spy) { i -= 1 }
  return ra[Math.min(ra.length-1, i-1)] // repeat the last one when we run out
}

// The role JSON for the given seat: a pure function of (world, seat,
// revealed). The mole's location stays hidden until the reveal ceremony
// completes.
function roleof(w, seat) {
  let x = { g: w.gam, i: seat, n: w.dealt.length }
  x.role = seat === w.spy ? "mole" : pickrole(w.loc.roles, seat, w.spy)
  x.loc = seat === w.spy && !revealed(w)
    ? "That's what you have to find out!"
    : w.loc.location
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
app.get('/api/state', (req, resp) => {
  const device = req.query.device
  checkdevice(device)
  const w = worldof(req.query.slug)
  const yourseat = seatof(w, device)
  if (revealed(w) && req.query.fresh === '1') { w.collected.add(device) }
  if (revealed(w) && (yourseat === null || w.collected.has(device))) {
    return resp.json(VIRGIN)
  }
  const i = w.lobby.findIndex(p => p.device === device)
  // Once dealt, the lobby IS the deal (no joins, no removals until the
  // next world), so row j speaks for seat j+1 and rows don't carry seats
  resp.json({ g: w.gam,
              lobby: w.lobby.map((p, j) => {
                const row = { name: p.name, rid: p.rid,
                              ready: w.readyset.has(j+1) }
                if (revealed(w)) {
                  row.role = roleof(w, j+1).role
                  row.mole = j+1 === w.spy
                }
                return row
              }),
              you: i === -1 ? null : i+1,
              revealed: revealed(w),
              aborter: w.aborter,
              role: yourseat === null ? null : roleof(w, yourseat) })
})

// POST your own name to take a row in the lobby. The name<->device binding
// happens here and only here.
app.post('/api/join', (req, resp) => {
  const { name, device, contexts, slug } = req.body
  checkdevice(device)
  const w = worldof(slug)
  checkcontexts(contexts)
  // A join after the reveal is the next cohort forming: the spent world is
  // discarded entirely -- no history survives a finale
  if (revealed(w)) { reset(w) }
  assert(w.gam === 0, 'gameinprogress')
  assert(typeof name === 'string' && name.length > 0, 'badname')
  assert(name === name.trim(), 'paddedname')
  assert(name.length <= 20, 'longname')
  assert(!w.lobby.some(p => p.name === name), 'nametaken', { name })
  assert(!w.lobby.some(p => p.device === device), 'alreadyjoined')
  assert(w.lobby.length < 12, 'lobbyfull')
  ridseq += 1
  w.lobby.push({ name, device, rid: ridseq, contexts })
  console.log(`[${slug}] lobby: ${name} joined (${w.lobby.length} present)`)
  resp.json(null)
})

// POST from a joined device to replace its row's context claims -- a
// change of heart is fine any time until the deal, which is when the
// location draw reads the rows' claims. The row object is replaced, not
// mutated, preserving the invariant that lets the deal freeze rows by
// shallow copy.
app.post('/api/contexts', (req, resp) => {
  const { device, contexts, slug } = req.body
  checkdevice(device)
  const w = worldof(slug)
  checkcontexts(contexts)
  assert(w.gam === 0, 'contextsfrozen')
  const i = w.lobby.findIndex(p => p.device === device)
  assert(i !== -1, 'notjoined')
  w.lobby[i] = { ...w.lobby[i], contexts }
  console.log(`[${slug}] lobby: ${w.lobby[i].name} now claims ` +
              `[${contexts}]`)
  resp.json(null)
})

// POST a rid to prune that row from the lobby. Public, like the lobby
// itself: any device may remove any row (it's how a phone that lost its
// uuid clears its own ghost). Only before the deal, though: once the game
// starts the lobby freezes until the next world.
app.post('/api/remove', (req, resp) => {
  const { rid, slug } = req.body
  const w = worldof(slug)
  assert(w.gam === 0, 'lobbyfrozen')
  const i = w.lobby.findIndex(p => p.rid === rid)
  assert(i !== -1, 'norow', { rid })
  const gone = w.lobby.splice(i, 1)[0]
  console.log(`[${slug}] lobby: ${gone.name} removed ` +
              `(${w.lobby.length} present)`)
  resp.json(null)
})

// POST from a dealt-in device to announce readiness for the role-reveal
app.post('/api/reveal', (req, resp) => {
  const { device, slug } = req.body
  checkdevice(device)
  const w = worldof(slug)
  const seat = seatof(w, device)
  assert(seat !== null, 'notdealt')
  assert(!w.readyset.has(seat), 'alreadyready')
  w.readyset.add(seat)
  console.log(
    `[${slug}] game ${w.gam}: seat ${seat} ready to reveal ` +
    `(${w.readyset.size}/${w.dealt.length})`)
  resp.json(null)
})

// POST from a dealt-in device to take back its role-reveal press -- a
// change of heart is fine any time up until the actual reveal
app.post('/api/unreveal', (req, resp) => {
  const { device, slug } = req.body
  checkdevice(device)
  const w = worldof(slug)
  const seat = seatof(w, device)
  assert(seat !== null, 'notdealt')
  assert(!revealed(w), 'toolate')
  assert(w.readyset.has(seat), 'nopress')
  w.readyset.delete(seat)
  console.log(`[${slug}] game ${w.gam}: seat ${seat} had a change of heart `
            + `(${w.readyset.size}/${w.dealt.length})`)
  resp.json(null)
})

// POST from ANY device to end the game NOW: every outstanding press counts
// as pressed, so the finale goes out with everyone's role exposed, the
// wanderer's included. The break-glass move for when someone -- or
// everyone -- wanders off mid-game: whoever remains in the room, dealt in
// or not, must be able to clear the table, else one wanderer bricks the
// world for eternity. A spoiler if pressed prematurely (the instructions
// say as much); the confirm dialog and the honor system are the only
// guards, same as everything else here. The finale stamps the aborter:
// the lobby name for a dealt player, else the device's self-described
// BLURB ("Mac Chrome en-US in Portland, OR"), which every force POST
// must carry -- printable ASCII, 64 chars max (the tauction deviceBlurb
// contract).
app.post('/api/forcereveal', (req, resp) => {
  const { device, slug, blurb } = req.body
  checkdevice(device)
  const w = worldof(slug)
  assert(typeof blurb === 'string' && blurb.length > 0 && blurb.length <= 64
         && /^[ -~]+$/.test(blurb), 'badblurb')
  assert(w.gam > 0, 'nogame')
  assert(!revealed(w), 'alreadyrevealed')
  const seat = seatof(w, device)
  w.aborter = seat === null ? { blurb } : { name: w.dealt[seat-1].name }
  w.readyset = new Set(w.dealt.map(p => seatof(w, p.device)))
  console.log(`[${slug}] game ${w.gam}: FORCE-REVEAL by ` +
              JSON.stringify(w.aborter))
  resp.json(null)
})

// POST from any joined device to deal a new game to the current lobby
app.post('/api/start', (req, resp) => {
  const { device, slug } = req.body
  checkdevice(device)
  const w = worldof(slug)
  assert(w.lobby.some(p => p.device === device), 'notjoined')
  assert(w.gam === 0, 'onedeal') // one deal per world; rejoin after the reveal
  w.dealt = w.lobby.slice() // rows are never mutated: a shallow copy freezes them
  w.gam += 1 // the one and only deal of this world
  w.spy = Math.floor(Math.random() * w.dealt.length)+1 // pick the mole!
  const contexts = new Set(w.dealt.flatMap(p => p.contexts))
  const locations = ll.lh.filter(h =>
    (h.contexts ?? []).every(c => contexts.has(c)))
  w.loc = locations[Math.floor(Math.random() * locations.length)] // random location
  console.log('-'.repeat(80))
  console.log(`[${slug}] NEW GAME ${w.gam} @ ${w.loc.location} of ` +
              `${locations.length} locations`)
  resp.json(null)
})

// GET /anything: that slug's game page -- the same page for every world;
// the client reads its slug back out of location.pathname. This route
// sits below every /api route and above the error handler; two-segment
// paths match nothing and 404.
app.get('/:slug', (req, resp) => {
  assert(SLUGRE.test(req.params.slug), 'badslug', { slug: req.params.slug })
  resp.sendFile(path.join(__dirname, 'pub', 'index.html'))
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
