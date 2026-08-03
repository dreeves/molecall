// Quals for the molecall server: lobby + deal + reveal-ceremony API.
// Run: node quals/server-quals.js   (or: npm run quals)
//
// Vocabulary (see server.js): the LOBBY is the list of players who've joined,
// each row a name bound at join time to a DEVICE (a uuid the browser mints
// once and keeps in localStorage). A DEAL is the frozen snapshot taken when a
// joined device starts a game. A SEAT is a 1-based position in the deal; a
// ROW is a position in the lobby, addressed by its RID (row id), a stable
// server-minted integer. Roles are secret, the lobby is public, and there is
// no rebinding: /state carries only the requesting device's own role. The
// game ends with the reveal CEREMONY -- every dealt player still in the
// lobby presses role-reveal -- and the resulting table is the FINALE: an
// ephemeral, one-shot-per-device delivery. Any request after collecting it
// (or from anyone who wasn't dealt in) sees a virgin server, and the next
// join actually resets the world. There is no new-game gesture: you refresh
// and rejoin.
//
// Worlds: every API request names a WORLD by its SLUG -- the path segment
// in molecall.com/slug, riding as the "slug" field (query for GETs, body
// for POSTs). Distinct slugs are fully independent games. The bare domain
// redirects to /main, and the helpers below default to the main world,
// taking an optional trailing slug for the multi-world quals.
//
// Every qual boots its own pristine server, so each replicata stands alone.

'use strict'
const assert = require('node:assert')
const ll = require('../data/locations.js')

const MOLELOC = "That's what you have to find out!"
// What a fresh (or freshly-forgetful) server says to anyone
const VIRGIN = { g: 0, lobby: [], you: null, revealed: false, role: null,
                 aborter: null }

const servers = [] // every booted listener, closed at the end
let base       // http://localhost:<port> of the current qual's server

// A pristine molecall server on an ephemeral port (busting the require
// cache resets the module-level game state)
function boot() {
  delete require.cache[require.resolve('../server.js')]
  const app = require('../server.js')
  const srv = app.listen(0)
  servers.push(srv)
  base = `http://localhost:${srv.address().port}`
}

async function get(path) {
  const r = await fetch(base + path)
  return { status: r.status, body: r.status === 200 ? await r.json() : null }
}
async function post(path, obj) {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(obj),
  })
  const body = (r.headers.get('content-type') ?? '').includes('json')
    ? await r.json() : null
  return { status: r.status, body }
}
const state   = (dev, slug = 'main') =>
  get(`/api/state?device=${dev}&slug=${slug}`)
// What the first sync after a page load sends (see client.js): the moment
// a player's look at the finale expires
const load    = (dev, slug = 'main') =>
  get(`/api/state?device=${dev}&slug=${slug}&fresh=1`)
const join    = (name, dev, contexts = [], slug = 'main') =>
  post('/api/join', { name, device: dev, contexts, slug })
const remove  = (rid, slug = 'main') => post('/api/remove', { rid, slug })
const start   = (dev, slug = 'main') => post('/api/start', { device: dev, slug })
const reveal   = (dev, slug = 'main') =>
  post('/api/reveal', { device: dev, slug })
const unreveal = (dev, slug = 'main') =>
  post('/api/unreveal', { device: dev, slug })
const force    = (dev, slug = 'main', blurb = 'Qual Rig en-US') =>
  post('/api/forcereveal', { device: dev, slug, blurb })
const claim    = (dev, contexts, slug = 'main') =>
  post('/api/contexts', { device: dev, contexts, slug })
// The requesting device's own role object, or null
const roleof  = async (dev) => (await state(dev)).body.role

// The lobby as just names, for shape-agnostic assertions
const names = (st) => st.lobby.map(p => p.name)
// The rid of the named row
const ridof = (st, name) => st.lobby.find(p => p.name === name).rid
// Join each [name, device] pair, asserting success
async function crew(...pairs) {
  for (const [name, dev, contexts] of pairs) {
    assert.equal((await join(name, dev, contexts)).status, 200,
                 `join ${name} failed`)
  }
}

// Run a deal under exact random draws: first the mole, then the location.
// Exhausting the two values also catches any accidental new source of magic.
async function rigrandom(draws, f) {
  const random = Math.random
  Math.random = () => draws.shift()
  try {
    const result = await f()
    assert.equal(draws.length, 0)
    return result
  } finally {
    Math.random = random
  }
}

// Start a two-player deal with seat 1 forced to be the mole, then return
// the location hash named to seat 2.
async function locationat(r) {
  await rigrandom([0, r], () => start('alice'))
  const name = (await roleof('bob')).loc
  return ll.lh.find(h => h.location === name)
}

async function main() {

  // --------------------------------------------------------------------------
  // Qual 1: Fresh boot.
  // Replicata: boot the server, ask for state before anyone joins.
  // Expectata: the virgin shape -- game 0, empty lobby, no row, no role.
  {
    boot()
    const { status, body } = await state('alice')
    assert.equal(status, 200)
    assert.deepEqual(body, VIRGIN)
  }

  // --------------------------------------------------------------------------
  // Qual 2: Joining puts your name in everyone's lobby.
  // Replicata: device alice joins as Danny.
  // Expectata: alice's state says you=1; a rival device sees the name (plus
  // a stable integer rid, a null seat, ready=false, and NO role field) but
  // you=null and role=null; device uuids never leak.
  {
    boot()
    await crew(['Danny', 'alice'])
    const a = (await state('alice')).body
    const b = (await state('bob')).body
    assert.deepEqual(names(a), ['Danny'])
    assert.ok(Number.isInteger(a.lobby[0].rid))
    // a row is exactly {name, rid, ready}: no seat (rows ARE seats once
    // dealt), no role (never rides unrevealed), no device uuid (never leaks)
    assert.deepEqual(Object.keys(a.lobby[0]).sort(), ['name', 'ready', 'rid'])
    assert.equal(a.lobby[0].ready, false)
    assert.equal(a.you, 1)
    assert.equal(a.role, null)
    assert.equal(b.you, null)
    assert.ok(!JSON.stringify(b).includes('alice'))
  }

  // --------------------------------------------------------------------------
  // Qual 3: The degenerate solo game. There's deliberately no 2-player
  // minimum -- no special case: the start header already warns not to
  // click early, and a premature solo start just plays the n=1 game where
  // you're necessarily the mole with nothing to do but role-reveal and
  // learn the location. (Reveal presses before any deal still 500.)
  // Replicata: alice, alone, presses role-reveal and its undo (no deal
  // yet), then start, then role-reveal for real.
  // Expectata: the pre-deal presses 500; the solo deal makes her the mole,
  // location hidden, seat 1 of 1; her lone press is unanimous; the finale
  // names a real location.
  {
    boot()
    await crew(['Danny', 'alice'])
    assert.equal((await reveal('alice')).status, 500)
    assert.equal((await unreveal('alice')).status, 500)
    assert.equal((await start('alice')).status, 200)
    const r = (await state('alice')).body.role
    assert.equal(r.role, 'mole')
    assert.equal(r.loc, MOLELOC)
    assert.deepEqual([r.i, r.n], [1, 1])
    await reveal('alice')
    const fin = (await state('alice')).body
    assert.equal(fin.revealed, true)
    assert.equal(fin.lobby[0].mole, true)
    const lh = ll.lh.find(h => h.location === fin.role.loc)
    assert.ok(lh, 'the finale names a real location')
  }

  // --------------------------------------------------------------------------
  // Qual 4: No double lives.
  // Replicata: a second join with a taken name, then one from a device
  // that's already in the lobby.
  // Expectata: 500 for both; lobby unchanged.
  {
    boot()
    await crew(['Danny', 'alice'])
    assert.equal((await join('Danny', 'imposter')).status, 500)
    assert.equal((await join('Zeb', 'alice')).status, 500)
    assert.deepEqual(names((await state('alice')).body), ['Danny'])
  }

  // --------------------------------------------------------------------------
  // Qual 5: Only a joined device can start a game.
  // Replicata: two players in; a drive-by device presses start.
  // Expectata: 500; still game 0.
  {
    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob'])
    assert.equal((await start('driveby')).status, 500)
    assert.equal((await state('bob')).body.g, 0)
  }

  // --------------------------------------------------------------------------
  // Qual 6: The deal -- exactly one per cohort.
  // Replicata: alice starts the game; both players fetch roles; alice
  // presses start again.
  // Expectata: game 1; each device gets its own seat (join order), exactly
  // one mole whose location is the find-out string; the second start 500s
  // (a game, once dealt, runs to its reveal -- no re-dealing, ever).
  {
    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob'])
    assert.equal((await start('alice')).status, 200)
    const ra = await roleof('alice')
    const rb = await roleof('bob')
    assert.equal(ra.g, 1)
    assert.deepEqual([ra.i, ra.n, rb.i, rb.n], [1, 2, 2, 2])
    const moles = [ra, rb].filter(r => r.role === 'mole')
    assert.equal(moles.length, 1)
    assert.equal(moles[0].loc, MOLELOC)
    assert.equal((await start('alice')).status, 500)
    assert.equal((await state('alice')).body.g, 1)
  }

  // --------------------------------------------------------------------------
  // Qual 7: Refreshing mid-game is idempotent. (THE bug the original design
  // had: the old server advanced a player counter on every GET, so a
  // double-GET, which some iPhones do, burned a seat and showed the wrong
  // role.)
  // Replicata: same device GETs /state three times mid-game.
  // Expectata: byte-identical responses.
  {
    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob'])
    await start('alice')
    const r1 = (await state('alice')).body
    const r2 = (await state('alice')).body
    const r3 = (await state('alice')).body
    assert.deepEqual(r1, r2)
    assert.deepEqual(r2, r3)
  }

  // --------------------------------------------------------------------------
  // Qual 8: No joining a game in progress. Once the deal happens, the
  // lobby IS the deal: no waiting room, no kibitzers.
  // Replicata: carol tries to join while game 1 is on.
  // Expectata: 500; the lobby, carol's nobody-ness, and the dealt roles
  // all unchanged.
  {
    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob'])
    await start('alice')
    const before = await roleof('alice')
    assert.equal((await join('Faire', 'carol')).status, 500)
    assert.deepEqual(names((await state('carol')).body), ['Danny', 'Bee'])
    assert.equal((await state('carol')).body.you, null)
    assert.equal((await state('carol')).body.role, null)
    assert.deepEqual(await roleof('alice'), before)
  }

  // --------------------------------------------------------------------------
  // Qual 9: Rids make removal race-proof.
  // Replicata: two people wield the x at once: one prunes Danny (row 1), and
  // the other -- whose screen still shows the old row order -- prunes Bee
  // using the rid their (stale) screen had for her.
  // Expectata: exactly Danny and Bee leave; Faire survives. Under row-index
  // removal the second click would have hit whoever slid into Bee's slot.
  {
    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob'], ['Faire', 'carol'])
    const st = (await state('x')).body
    await remove(ridof(st, 'Danny'))
    assert.equal((await remove(ridof(st, 'Bee'))).status, 200)
    assert.deepEqual(names((await state('x')).body), ['Faire'])
  }

  // --------------------------------------------------------------------------
  // Qual 10: The lobby freezes at the deal.
  // Replicata: three join; one is pruned pre-game; the game starts; someone
  // tries to prune another player mid-game.
  // Expectata: the pre-game prune works, public, and reopens the join form
  // for the pruned device (that's how typos and ghost rows get fixed); the
  // mid-game prune 500s; the dealt roles are untouched throughout.
  {
    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob'], ['Faire', 'carol'])
    const st = (await state('nobody')).body
    assert.equal((await remove(ridof(st, 'Faire'))).status, 200)
    assert.equal((await state('carol')).body.you, null)
    await start('alice')
    const before = await roleof('alice')
    const st2 = (await state('nobody')).body
    assert.equal((await remove(ridof(st2, 'Danny'))).status, 500)
    assert.deepEqual(names((await state('alice')).body), ['Danny', 'Bee'])
    assert.deepEqual(await roleof('alice'), before)
  }

  // --------------------------------------------------------------------------
  // Qual 11: The wanderer story, end to end.
  // Replicata: mid-game, Danny wanders off with his press outstanding. Bee
  // presses role-reveal, waits in vain, then force-reveals. Later both
  // devices rejoin for the next game.
  // Expectata: the force-reveal completes the ceremony unilaterally -- the
  // finale exposes everyone's roles, the wanderer's included; rejoining
  // resets the world; the fresh game deals normally.
  {
    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob'])
    await start('bob')
    await reveal('bob')
    assert.equal((await state('bob')).body.revealed, false) // waiting on Danny
    assert.equal((await state('bob')).body.aborter, null)   // no abort (yet)
    assert.equal((await force('bob')).status, 200)
    const fin = (await state('bob')).body
    assert.equal(fin.revealed, true)
    // the finale names who pulled the lever
    assert.deepEqual(fin.aborter, { name: 'Bee' })
    assert.deepEqual(fin.lobby.map(p => typeof p.role), ['string', 'string'])
    assert.equal(fin.lobby.filter(p => p.mole === true).length, 1)
    await crew(['Danny', 'alice'], ['Bee', 'bob']) // next cohort: world resets
    assert.equal((await start('bob')).status, 200)
    const r = (await state('alice')).body.role
    assert.equal(r.g, 1) // game numbers restart with each fresh world
    assert.equal(r.n, 2)
  }

  // --------------------------------------------------------------------------
  // Qual 12: Full table: exactly one mole, everyone else at the same real
  // location with roles drawn from that location's role list.
  // Replicata: a 4-player game, every role fetched.
  // Expectata: one mole; three matching locations; non-mole roles all from
  // that location's list in data/locations.js.
  {
    boot()
    const devs = ['d1', 'd2', 'd3', 'd4']
    await crew(...devs.map((d, i) => ['P' + i, d]))
    await start('d1')
    const roles = []
    for (const d of devs) { roles.push(await roleof(d)) }
    const moles = roles.filter(r => r.role === 'mole')
    assert.equal(moles.length, 1)
    const rest = roles.filter(r => r.role !== 'mole')
    const locnames = new Set(rest.map(r => r.loc))
    assert.equal(locnames.size, 1)
    const lh = ll.lh.find(h => h.location === rest[0].loc)
    assert.ok(lh, `location ${rest[0].loc} exists in data/locations.js`)
    for (const r of rest) { assert.ok(lh.roles.includes(r.role)) }
  }

  // --------------------------------------------------------------------------
  // Qual 13: More players than roles repeats the last role.
  // Replicata: a full game of 12 on whatever location comes up.
  // Expectata: every non-mole role is from the list, and only the list's
  // LAST role is ever allowed to repeat.
  {
    boot()
    await crew(...Array.from({ length: 12 }, (_, i) => ['Q' + i, 'q' + i]))
    await start('q0')
    const roles = []
    for (let i = 0; i < 12; i++) { roles.push(await roleof('q' + i)) }
    const rest = roles.filter(r => r.role !== 'mole')
    const lh = ll.lh.find(h => h.location === rest[0].loc)
    const last = lh.roles[lh.roles.length - 1]
    for (const r of rest) {
      const dupe = rest.filter(x => x.role === r.role).length > 1
      assert.ok(!dupe || r.role === last,
        `only the last role (${last}) may repeat, not ${r.role}`)
    }
  }

  // --------------------------------------------------------------------------
  // Qual 14: The mole seat varies across games (spy is actually random),
  // playing rounds the real way: reveal, then everyone rejoins.
  // Replicata: 50 full join-deal-reveal rounds of the same two devices.
  // Expectata: both seats get to be the mole at least once.
  {
    boot()
    const molepos = new Set()
    for (let i = 0; i < 50; i++) {
      await crew(['Xerxes', 'x1'], ['Yolanda', 'x2']) // resets a spent world
      assert.equal((await start('x1')).status, 200)
      const r = await roleof('x1')
      molepos.add(r.role === 'mole' ? 1 : 2)
      await reveal('x1')
      await reveal('x2')
    }
    assert.deepEqual([...molepos].sort(), [1, 2])
  }

  // --------------------------------------------------------------------------
  // Qual 15: A full lobby is full.
  // Replicata: a 13th player tries to join a 12-player lobby.
  // Expectata: 500.
  {
    boot()
    await crew(...Array.from({ length: 12 }, (_, i) => ['Q' + i, 'q' + i]))
    assert.equal((await join('Unlucky', 'thirteen')).status, 500)
  }

  // --------------------------------------------------------------------------
  // Qual 16: Garbage in, 500 out (anti-postel: fail loudly, never fix up).
  // Replicata: malformed requests of every stripe -- each carrying a legal
  // slug so it trips exactly the check it's named for, plus a batch of
  // missing/malformed slugs. Expectata: HTTP 500 for each; no silent
  // coercion. And /api/getrole is gone (its job merged into /api/state),
  // so it 404s.
  {
    boot()
    const j = (extra) => post('/api/join', { slug: 'main', ...extra })
    assert.equal((await j({ name: 'Nemo', device: 'z' })).status, 500)
    assert.equal((await j({
      name: 'Nemo', device: 'z', contexts: 'beeminder',
    })).status, 500)
    assert.equal((await j({
      name: 'Nemo', device: 'z', contexts: ['unknown'],
    })).status, 500)
    assert.equal((await j({
      name: 'Nemo', device: 'z', contexts: ['beeminder', 'beeminder'],
    })).status, 500)
    assert.equal((await j({
      name: 'Nemo', device: 'z', contexts: [42],
    })).status, 500)
    assert.equal((await j({ name: '', device: 'z' })).status, 500)
    assert.equal((await j({ name: '  ', device: 'z' })).status, 500)
    assert.equal((await j({ name: ' pad ', device: 'z' })).status, 500)
    assert.equal((await j({ name: 'x'.repeat(21), device: 'z' })).status, 500)
    assert.equal((await j({ name: 42, device: 'z' })).status, 500)
    assert.equal((await j({ name: 'Nemo' })).status, 500)
    assert.equal((await post('/api/remove', { rid: 0, slug: 'main' })).status,
                 500)
    assert.equal((await post('/api/remove', { rid: 999999, slug: 'main' }))
                 .status, 500)
    assert.equal((await post('/api/remove', { rid: 1.5, slug: 'main' }))
                 .status, 500)
    assert.equal((await post('/api/remove', { slug: 'main' })).status, 500)
    assert.equal((await post('/api/start', { slug: 'main' })).status, 500)
    assert.equal((await post('/api/reveal', { slug: 'main' })).status, 500)
    assert.equal((await post('/api/reveal', {
      device: 'driveby', slug: 'main',
    })).status, 500)
    assert.equal((await post('/api/unreveal', { slug: 'main' })).status, 500)
    assert.equal((await post('/api/unreveal', {
      device: 'driveby', slug: 'main',
    })).status, 500)
    assert.equal((await post('/api/forcereveal', { slug: 'main' })).status,
                 500)
    // blurbs: absent, empty, overlong, or beyond printable ASCII refuse
    // loudly (the tauction deviceBlurb contract: printable ASCII, <= 64)
    assert.equal((await post('/api/forcereveal', {
      device: 'z', slug: 'main',
    })).status, 500)
    assert.equal((await post('/api/forcereveal', {
      device: 'z', slug: 'main', blurb: '',
    })).status, 500)
    assert.equal((await post('/api/forcereveal', {
      device: 'z', slug: 'main', blurb: 'x'.repeat(65),
    })).status, 500)
    assert.equal((await post('/api/forcereveal', {
      device: 'z', slug: 'main', blurb: 'énigme',
    })).status, 500)
    assert.equal((await post('/api/contexts', { slug: 'main' })).status, 500)
    assert.equal((await post('/api/contexts', {
      device: 'z', contexts: ['beeminder'],
    })).status, 500)
    assert.equal((await get('/api/state?slug=main')).status, 500)
    // slugs: absent, empty, and every illegal shape refuse loudly
    assert.equal((await get('/api/state?device=z')).status, 500)
    assert.equal((await get('/api/state?device=z&slug=')).status, 500)
    assert.equal((await get('/api/state?device=z&slug=no%20spaces')).status,
                 500)
    assert.equal((await get('/api/state?device=z&slug=no.dots')).status, 500)
    assert.equal((await post('/api/join', {
      name: 'Nemo', device: 'z', contexts: [],
    })).status, 500)
    assert.equal((await post('/api/join', {
      name: 'Nemo', device: 'z', contexts: [], slug: 42,
    })).status, 500)
    assert.equal((await get('/api/getrole?device=z')).status, 404)
  }

  // --------------------------------------------------------------------------
  // Qual 17: The role-reveal ceremony.
  // Replicata: a 3-player game, then reveal presses one by one, with one
  // change of heart along the way.
  // Expectata, in order: (a) after the deal every row shows ready=false
  // and NO role field; (b) one press flips only that row's ready flag;
  // (c) a double-press 500s; (c2) a press can be taken back -- the flag
  // clears, a second take-back 500s, and re-pressing works; (d) nobody can
  // join mid-ceremony; (e) the mole's own /state still hides the location
  // while presses are outstanding; (f) the last press flips revealed: each
  // player's finale has every row's role, exactly one mole:true, and the
  // mole's own role finally names the real location; (g) the finale is
  // frozen: no pruning, no re-dealing, no taking back the press -- refresh
  // and rejoin.
  {
    boot()
    await crew(['R1', 'r1'], ['R2', 'r2'], ['R3', 'r3'])
    await start('r1')

    // (a) nobody ready, no roles in rows
    let st = (await state('r1')).body
    assert.equal(st.revealed, false)
    assert.deepEqual(st.lobby.map(p => p.ready), [false, false, false])
    assert.ok(!JSON.stringify(st.lobby).includes('"role"'))

    // the mole, identified by their own private role
    const roles = {}
    for (const d of ['r1', 'r2', 'r3']) { roles[d] = await roleof(d) }
    const moledev = ['r1', 'r2', 'r3'].find(d => roles[d].role === 'mole')
    const trueloc = roles[['r1', 'r2', 'r3'].find(d => d !== moledev)].loc

    // (b) one press flips one flag
    assert.equal((await reveal('r2')).status, 200)
    st = (await state('r1')).body
    assert.deepEqual(st.lobby.map(p => p.ready), [false, true, false])
    assert.equal(st.revealed, false)

    // (c) double-press is loud
    assert.equal((await reveal('r2')).status, 500)

    // (c2) a change of heart: the press comes back off, once
    assert.equal((await unreveal('r2')).status, 200)
    st = (await state('r1')).body
    assert.deepEqual(st.lobby.map(p => p.ready), [false, false, false])
    assert.equal((await unreveal('r2')).status, 500) // nothing to take back
    assert.equal((await reveal('r2')).status, 200) // and heart re-hardened
    st = (await state('r1')).body
    assert.deepEqual(st.lobby.map(p => p.ready), [false, true, false])

    // (d) and there's no getting into a game in progress
    assert.equal((await join('Kibitzer', 'kib')).status, 500)

    // (e) mole location still hidden while presses are outstanding
    assert.equal((await roleof(moledev)).loc, MOLELOC)

    // (f) the last press reveals everything -- once, to each player
    await reveal('r1')
    await reveal('r3')
    const fin = (await state(moledev)).body
    assert.equal(fin.revealed, true)
    assert.equal(fin.aborter, null) // unanimous, nobody aborted anything
    assert.deepEqual(fin.lobby.map(p => typeof p.role),
                     ['string', 'string', 'string'])
    assert.equal(fin.lobby.filter(p => p.mole === true).length, 1)
    assert.equal(fin.lobby.find(p => p.mole).role, 'mole')
    assert.equal(fin.role.loc, trueloc) // the mole's long-awaited answer

    // (g) frozen: no pruning, no dealing, no changes of heart; the next
    // game is a fresh world
    assert.equal((await remove(ridof(fin, 'R1'))).status, 500)
    assert.equal((await start('r1')).status, 500)
    assert.equal((await unreveal('r1')).status, 500)
  }

  // --------------------------------------------------------------------------
  // Qual 18: Force-reveal is for ANYONE -- that's the whole point -- but
  // only while there's a live game. The wanderer scenario includes
  // everyone wandering off, and the people left in the room are then, by
  // definition, not dealt in; they must still be able to clear the table.
  // The finale stamps the aborter: the lobby name for a dealt player, the
  // device's self-described blurb (sent with every force POST) for
  // anyone else.
  // Replicata: force-reveal before any deal; then mid-game from a device
  // that never joined anything; then once more after the reveal.
  // Expectata: 500 (nothing to force); 200 (the rescue, from a pure
  // bystander -- premature and game-ruining is allowed, as the
  // instructions warn), the bystander's blurb on the finale; 500 (already
  // revealed). The bystander who pulled the lever isn't owed a finale:
  // they weren't dealt in.
  {
    boot()
    await crew(['R1', 'r1'], ['R2', 'r2'])
    assert.equal((await force('r1')).status, 500) // no deal yet
    await start('r1')
    assert.equal((await force('bystander')).status, 200)
    const fin = (await state('r1')).body
    assert.equal(fin.revealed, true)
    assert.deepEqual(fin.aborter, { blurb: 'Qual Rig en-US' })
    assert.equal((await force('r1')).status, 500) // already revealed
    assert.deepEqual((await state('bystander')).body, VIRGIN)
  }

  // --------------------------------------------------------------------------
  // Qual 19: The finale is ephemeral at the page-load boundary -- polls
  // within one page-view re-serve it stably, a reload expires it, and
  // everyone else sees a virgin server throughout.
  // (Two regressions pinned here. One: a fresh phone opening molecall.com
  // between games must see nothing -- not roles, not names, not any hint a
  // game ever happened. Two: the finale must NOT be a burn-on-first-read,
  // because a client legitimately has overlapping reads in flight -- a
  // gesture's sync racing the 2s poll -- and on Firefox the poll's virgin
  // response landed last and threw the force-revealer back to the join
  // page. Reads must be repeatable; only a page LOAD expires the look.)
  // Replicata: finish a reveal; poll thrice as a player; reload as that
  // player; look as a fresh device; reload mid-game as a control; then a
  // new player joins.
  // Expectata: every poll within the page-view serves the same finale; the
  // reload gets virgin and so does every request after it; the fresh
  // device sees virgin from the first moment; a mid-game reload changes
  // nothing (roles survive refreshes until the finale); the join resets
  // the world for real.
  {
    boot()
    await crew(['R1', 'r1'], ['R2', 'r2'])
    await start('r1')
    const midgame = (await load('r1')).body // a mid-game reload, as control
    assert.equal(midgame.g, 1)
    assert.equal(typeof midgame.role.role, 'string')
    await reveal('r1')
    await reveal('r2')
    assert.deepEqual((await state('nosy')).body, VIRGIN) // no history, ever
    const fin = (await state('r1')).body
    assert.equal(fin.revealed, true)
    assert.equal(typeof fin.role.role, 'string')
    assert.equal(fin.lobby.filter(p => p.mole === true).length, 1)
    assert.deepEqual((await state('r1')).body, fin) // polls are harmless...
    assert.deepEqual((await state('r1')).body, fin) // ...and repeatable
    assert.deepEqual((await load('r1')).body, VIRGIN) // the reload expires it
    assert.deepEqual((await state('r1')).body, VIRGIN) // for good
    await crew(['Newbie', 'n1']) // the next cohort begins: world resets
    const st = (await state('n1')).body
    assert.deepEqual(names(st), ['Newbie'])
    assert.equal(st.g, 0)
    // r2 never reloaded; the reset takes precedence anyway: they're now
    // just another visitor of the new world -- no role, no old game
    const r2vu = (await state('r2')).body
    assert.deepEqual(names(r2vu), ['Newbie'])
    assert.equal(r2vu.you, null)
    assert.equal(r2vu.revealed, false)
    assert.equal(r2vu.role, null)
    assert.ok(!JSON.stringify(r2vu.lobby).includes('"role"'))
  }

  // --------------------------------------------------------------------------
  // Qual 20: The permission matrix. A world is in one of three states --
  // FRESH (people joining, no deal), LIVE (dealt, ceremony pending), SPENT
  // (revealed) -- and every gesture is legal in exactly the states it
  // should be. One sweep per state, knocking on every door.
  // Replicata: drive one world FRESH -> LIVE -> SPENT, trying everything
  // at each stop.
  // Expectata: FRESH allows join/remove/start and context claims and
  // refuses the reveal family; LIVE allows only the reveal family for
  // players -- and force-reveal for anyone at all; SPENT refuses
  // everything except the join that begins the next world.
  {
    boot()
    // FRESH: join/remove/start/claims legal, reveal family not
    await crew(['A', 'a'], ['B', 'b'])
    assert.equal((await claim('a', ['beeminder'])).status, 200)
    assert.equal((await reveal('a')).status, 500)
    assert.equal((await unreveal('a')).status, 500)
    assert.equal((await force('a')).status, 500)
    await crew(['C', 'c'])
    assert.equal((await remove(ridof((await state('a')).body, 'C'))).status,
                 200)
    // LIVE: reveal family legal, everything else not
    await start('a')
    assert.equal((await join('D', 'd')).status, 500)
    assert.equal((await remove(ridof((await state('a')).body, 'B'))).status,
                 500)
    assert.equal((await claim('a', ['beeminder'])).status, 500)
    assert.equal((await start('a')).status, 500)
    assert.equal((await reveal('a')).status, 200)
    assert.equal((await unreveal('a')).status, 200)
    await reveal('a')
    // ...and the break-glass lever is anyone's to pull
    assert.equal((await force('outsider')).status, 200)
    // SPENT: everything refused except the world-resetting join
    assert.equal((await remove(1)).status, 500)
    assert.equal((await start('a')).status, 500)
    assert.equal((await claim('a', ['beeminder'])).status, 500)
    assert.equal((await reveal('a')).status, 500)
    assert.equal((await unreveal('a')).status, 500)
    assert.equal((await force('a')).status, 500)
    assert.equal((await join('D', 'd')).status, 200)
    assert.deepEqual(names((await state('d')).body), ['D'])
  }

  // --------------------------------------------------------------------------
  // Qual 21: Force-reveal on a one-player game. (The reported bug: the
  // "race condition" popup after a solo force-reveal. This qual proves the
  // server side is clean -- solo force works, and only a SECOND force, on
  // the already-revealed finale, 500s. The real culprit was the client's
  // force-reveal link being the one always-clickable control on the page:
  // any click in an illegal state fed the catch-all alert. It now grays
  // inert except mid-game.)
  // Replicata: solo join, start, force-reveal without ever pressing
  // role-reveal; then force again on the finale.
  // Expectata: 200; revealed; the solo mole's finale names a real
  // location; the second force 500s.
  {
    boot()
    await crew(['Danny', 'alice'])
    await start('alice')
    assert.equal((await force('alice')).status, 200)
    const fin = (await state('alice')).body
    assert.equal(fin.revealed, true)
    // even a self-abort gets the credit
    assert.deepEqual(fin.aborter, { name: 'Danny' })
    assert.equal(fin.lobby[0].mole, true)
    assert.ok(ll.lh.some(h => h.location === fin.role.loc))
    assert.equal((await force('alice')).status, 500) // the popup's trigger
  }

  // --------------------------------------------------------------------------
  // Qual 22: The lockout that makes force-reveal public: a solo player
  // starts a game and wanders off forever. Everyone else arrives to "Game
  // in progress and you missed it!" -- can't join, can't reveal -- and
  // without a public break-glass the table is bricked for eternity (the
  // polling even keeps the server awake). A fresh slug is an escape too,
  // but the bricked world would sit hostage at its URL forever.
  // Replicata: alice starts a solo game and vanishes; bob arrives, can't
  // join, force-reveals, then joins and deals his own game.
  // Expectata: bob's join 500s while alice's game lives; his force 200s;
  // his join then reopens the world (the spent game evaporates) and his
  // own game deals normally.
  {
    boot()
    await crew(['Danny', 'alice'])
    await start('alice')
    assert.equal((await join('Bee', 'bob')).status, 500) // locked out...
    assert.equal((await force('bob')).status, 200)       // ...break glass
    assert.equal((await join('Bee', 'bob')).status, 200) // world reopens
    await start('bob')
    assert.equal((await state('bob')).body.role.n, 1)
    assert.deepEqual(names((await state('bob')).body), ['Bee'])
  }

  // --------------------------------------------------------------------------
  // Qual 23: Every refusal names its cause -- as a CODE, stringles-style
  // (a la tauction): the server sends no user-visible English, it refuses
  // in {code, ...args} JSON, and the refusalCopy table in pub/stringles.js
  // turns codes into copy client-side. Quals assert codes, never copy, so
  // wordsmithing in stringles can never break them.
  // Replicata: trip a representative refusal of each flavor; read bodies.
  // Expectata: status 500 AND the right code (plus args where they ride).
  {
    boot()
    await crew(['Danny', 'alice'])
    assert.equal((await post('/api/join', {
      name: 'Bad Context', device: 'bad', contexts: ['unknown'],
      slug: 'main',
    })).body.code, 'badcontexts')
    assert.equal((await post('/api/join', {
      name: 'Nemo', device: 'z', contexts: [], slug: 'sp ace',
    })).body.code, 'badslug')
    assert.equal((await join('Danny', 'imposter')).body.code, 'nametaken')
    assert.equal((await join('Danny', 'imposter')).body.name, 'Danny')
    assert.equal((await join('Zeb', 'alice')).body.code, 'alreadyjoined')
    await crew(...Array.from({ length: 11 }, (_, i) => ['Q' + i, 'q' + i]))
    assert.equal((await join('Unlucky', 'thirteen')).body.code, 'lobbyfull')
    assert.equal((await start('driveby')).body.code, 'notjoined')
    await start('alice')
    assert.equal((await join('Late', 'late')).body.code, 'gameinprogress')
    assert.equal((await remove(1)).body.code, 'lobbyfrozen')
    assert.equal((await start('alice')).body.code, 'onedeal')
    assert.equal((await unreveal('alice')).body.code, 'nopress')
    assert.equal((await post('/api/forcereveal', {
      device: 'driveby', slug: 'main', blurb: 42,
    })).body.code, 'badblurb')
    await reveal('alice')
    assert.equal((await reveal('alice')).body.code, 'alreadyready')
    assert.equal((await reveal('bystander')).body.code, 'notdealt')
  }

  // --------------------------------------------------------------------------
  // Qual 24: Context-free players only draw context-free locations.
  // Replicata: two players join with no checkmarks; rig the location draw
  // to index 10 in the unfiltered 72-location database, a Beeminder place.
  // Expectata: filtering happens before sampling, so the result is one of
  // the 59 public locations and has no contexts field.
  {
    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob'])
    assert.equal((await locationat(10.5 / 72)).contexts, undefined)
  }

  // --------------------------------------------------------------------------
  // Qual 25: Any joined player can unlock a context; the starter needn't.
  // Replicata: Danny joins context-free and starts; Bee joins with only the
  // Beeminder checkmark, then only the Soule-Reeves checkmark in a fresh
  // world. Rig each draw to the first newly eligible location.
  // Expectata: each deal may draw the context claimed by Bee, and no other.
  {
    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob', ['beeminder']])
    assert.deepEqual((await locationat(10.5 / 61)).contexts, ['beeminder'])

    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob', ['soule-reeves']])
    assert.deepEqual((await locationat(17.5 / 70)).contexts,
                     ['soule-reeves'])
  }

  // --------------------------------------------------------------------------
  // Qual 26: Context claims union across the lobby and leave with a row.
  // Replicata: Danny claims Beeminder and Bee claims Soule-Reeves; draw from
  // each restricted family in separate worlds. Then remove the sole
  // Beeminder claimant before a third deal and aim at a Beeminder row again.
  // Expectata: the first two draws are admitted by different players' claims;
  // after removal the restricted row is excluded again.
  {
    boot()
    await crew(['Danny', 'alice', ['beeminder']],
               ['Bee', 'bob', ['soule-reeves']])
    assert.deepEqual((await locationat(10.5 / 72)).contexts, ['beeminder'])

    boot()
    await crew(['Danny', 'alice', ['beeminder']],
               ['Bee', 'bob', ['soule-reeves']])
    assert.deepEqual((await locationat(19.5 / 72)).contexts,
                     ['soule-reeves'])

    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob', ['beeminder']])
    const st = (await state('nobody')).body
    await remove(ridof(st, 'Bee'))
    await crew(['Faire', 'bob'])
    assert.equal((await locationat(10.5 / 72)).contexts, undefined)
  }

  // --------------------------------------------------------------------------
  // Qual 27: Every context on a location needs a claimant.
  // Replicata: append a synthetic two-context location; rig the last draw
  // first with only Beeminder claimed, then with both contexts claimed.
  // Expectata: one claim excludes the fixture; the union of both admits it.
  {
    const fixture = {
      location: 'QUAL multi-context fixture',
      contexts: ['beeminder', 'soule-reeves'],
      roles: ['QUAL role'],
    }
    ll.lh.push(fixture)
    try {
      boot()
      await crew(['Danny', 'alice'], ['Bee', 'bob', ['beeminder']])
      assert.notEqual(await locationat(60.5 / 61), fixture)

      boot()
      await crew(['Danny', 'alice', ['beeminder']],
                 ['Bee', 'bob', ['soule-reeves']])
      assert.equal(await locationat(72.5 / 73), fixture)
    } finally {
      assert.equal(ll.lh.pop(), fixture)
    }
  }

  // --------------------------------------------------------------------------
  // Qual 28: The front door redirects. molecall.com is just the "main"
  // world, so hitting / must land you at /main.
  // Replicata: GET / without following redirects.
  // Expectata: a 302 pointing at /main.
  {
    boot()
    const r = await fetch(base + '/', { redirect: 'manual' })
    assert.equal(r.status, 302)
    assert.equal(r.headers.get('location'), '/main')
  }

  // --------------------------------------------------------------------------
  // Qual 29: Any legal slug serves the game page; garbage paths refuse.
  // Replicata: GET a never-mentioned slug, a dotted slug, a two-segment
  // path.
  // Expectata: the game page (HTML naming MoleCall) for the legal slug;
  // 500 for the dotted one (anti-postel, badslug); 404 for the deep path.
  // And a mere page visit doesn't create a world: /api/state on that slug
  // still answers virgin.
  {
    boot()
    const r = await fetch(base + '/aardvark')
    assert.equal(r.status, 200)
    assert.match(r.headers.get('content-type'), /html/)
    assert.match(await r.text(), /MoleCall/)
    assert.equal((await fetch(base + '/no.dots')).status, 500)
    assert.equal((await fetch(base + '/foo/bar')).status, 404)
    assert.deepEqual((await state('nosy', 'aardvark')).body, VIRGIN)
  }

  // --------------------------------------------------------------------------
  // Qual 30: Distinct slugs are distinct worlds -- simultaneous games.
  // Replicata: Danny (device alice) joins main; the same name and device
  // joins attic too; main deals; Bee joins attic mid-main-game; attic
  // deals, runs its whole reveal ceremony, and resets via a fresh join --
  // all while main's game hangs mid-ceremony, untouched.
  // Expectata: each world sees only its own lobby, deal, and finale, and
  // nothing done in one ever shows up in the other.
  {
    boot()
    await crew(['Danny', 'alice'])
    assert.deepEqual((await state('alice', 'attic')).body, VIRGIN)
    assert.equal((await join('Danny', 'alice', [], 'attic')).status, 200)
    await start('alice')
    assert.equal((await state('alice')).body.g, 1)
    assert.equal((await state('alice', 'attic')).body.g, 0)
    assert.equal((await join('Bee', 'bob', [], 'attic')).status, 200)
    assert.deepEqual(names((await state('alice', 'attic')).body),
                     ['Danny', 'Bee'])
    assert.deepEqual(names((await state('alice')).body), ['Danny'])
    assert.equal((await start('bob', 'attic')).status, 200)
    await reveal('alice', 'attic')
    await reveal('bob', 'attic')
    assert.equal((await state('bob', 'attic')).body.revealed, true)
    assert.equal((await state('alice')).body.revealed, false)
    assert.equal((await join('Cee', 'carol', [], 'attic')).status, 200)
    assert.equal((await state('carol', 'attic')).body.g, 0)
    assert.equal((await state('alice')).body.g, 1) // main's game still on
  }

  // --------------------------------------------------------------------------
  // Qual 31: Context claims stay live until the deal. (The reported bug:
  // the checkboxes grayed out at join, but the location draw doesn't read
  // claims until start, so committing them that early is wrong.)
  // Replicata: two context-free players join and Danny claims beeminder
  // post-join; then, in a fresh world, Danny joins WITH beeminder and
  // disclaims it post-join. Each deal is rigged at the tell-tale index.
  // Expectata: the post-join claim admits the beeminder location; the
  // post-join disclaim excludes it (only the 59 public locations remain).
  {
    boot()
    await crew(['Danny', 'alice'], ['Bee', 'bob'])
    assert.equal((await claim('alice', ['beeminder'])).status, 200)
    assert.deepEqual((await locationat(10.5 / 61)).contexts, ['beeminder'])

    boot()
    await crew(['Danny', 'alice', ['beeminder']], ['Bee', 'bob'])
    assert.equal((await claim('alice', [])).status, 200)
    assert.equal((await locationat(10.5 / 59)).contexts, undefined)
  }

  // --------------------------------------------------------------------------
  // Qual 32: The claims gesture knows its place, by code.
  // Replicata: a bystander claims; a joined player claims garbage; the
  // game starts and a dealt player claims.
  // Expectata: notjoined, badcontexts (twice), contextsfrozen.
  {
    boot()
    await crew(['Danny', 'alice'])
    assert.equal((await claim('bystander', ['beeminder'])).body.code,
                 'notjoined')
    assert.equal((await claim('alice', ['bogus'])).body.code, 'badcontexts')
    assert.equal((await claim('alice', 'beeminder')).body.code, 'badcontexts')
    await start('alice')
    assert.equal((await claim('alice', ['beeminder'])).body.code,
                 'contextsfrozen')
  }

  for (const srv of servers) { srv.close() }
  console.log('all server quals green')
}

main().catch(e => { console.error(e); process.exit(1) })
