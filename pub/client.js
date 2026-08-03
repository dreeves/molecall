// -----------------------------------------------------------------------------
// The join flow: everyone types their own name on their own phone, which
// binds their name to DEVICE, a uuid this browser mints once and keeps in
// localStorage. The lobby grows live on every screen (2s poll of /state,
// which also carries your own role) and when the circle agrees everyone's
// in, someone taps Start The Game. The game ends with the reveal ceremony:
// everyone presses role-reveal! (or someone force-reveals, if a player
// wandered off), and the unanimous press yields the FINALE -- the table of
// who was what, mole in amber. The finale is ephemeral at the page-load
// boundary: the first sync after a load says fresh=1, which expires this
// device's look, so reloading always lands on a virgin join screen. Within
// one page view the polls just keep re-serving the finale, so this client
// stays a pure function of the polled state -- no freeze, no terminal
// modes. No new-game button either; you refresh and rejoin.
//
// The UI: the roster is always the first thing under the title, then the
// readout, and each control shows only for whoever can act on it -- the
// join form until you've joined (or, if the game already started without
// you, the sorry-you-missed-it notice instead, which also offers the hop
// to a fresh world at another slug), the start button until the
// deal, role-reveal! while you're in a live game, and after the reveal
// just the results, until a reload or the next cohort's joins. Every
// visibility is one boolean of server state; there are no modes.
// The h1's block cursor: 3 blinks at page load for fun, a normal blink
// while the reveal ceremony is underway and you're one of several
// holdouts, and a fast blink when you're the last holdout -- everyone's
// waiting on YOU.

const dashboard = document.getElementById('dashboard')
const abortEl   = document.getElementById('abortbanner')
const lobbyEl   = document.getElementById('lobby')
const rolebox   = document.getElementById('rolebox')
const missed    = document.getElementById('missed')
const slugform  = document.getElementById('slugform')
const joinform  = document.getElementById('joinform')
const joinbtn   = document.getElementById('submit-join')
const startbtn  = document.getElementById('startbtn')
const starthdr  = document.getElementById('starthdr')
const revealbtn = document.getElementById('revealbtn')
const forcelink = document.getElementById('forcereveal')
const contextFields = [...document.querySelectorAll('input[name="contexts"]')]

if (localStorage.getItem('molecall-device') === null) {
  localStorage.setItem('molecall-device', crypto.randomUUID())
}
const DEVICE = localStorage.getItem('molecall-device')

// The SLUG names this page's world: the path segment in molecall.com/slug
// (the server redirects the bare domain to /main). Every request carries
// it, so simultaneous games at different slugs never touch.
const SLUG = location.pathname.slice(1)

// This browser's self-description, minted tauction-style: "Mac Chrome
// en-US in Portland, OR". OS and browser from a user-agent lookup table,
// language from the browser. The location tail starts as the IANA
// timezone ("America/Chicago") -- free, permissionless, and often
// city-named -- and locate() upgrades it to city precision when the IP
// lookup lands. Decoration on the honor system, all of it; it rides
// every force-reveal POST and the server stamps it on the finale only
// when the forcer isn't dealt in (a name beats a blurb).
const BLURBBASE = (() => {
  const ua = navigator.userAgent
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows PC' : /Linux/.test(ua) ? 'Linux box'
    : mysteryDevice
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox'
    : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : ''
  return [os, br, navigator.language].filter(Boolean).join(' ')
})()

// the server's blurb contract is printable ASCII, max 64 chars: ASCII-fy
// (São Paulo -> Sao Paulo -- NFD splits off the combining marks, the
// filter drops them) and clamp, so decoration can never cost anyone the
// break-glass lever
const clampblurb = (s) =>
  s.normalize('NFD').replace(/[^ -~]/g, '').slice(0, 64)

let DEVBLURB = clampblurb(
  BLURBBASE + ' in ' + Intl.DateTimeFormat().resolvedOptions().timeZone)

// Rough geography for the blurb, from a free IP lookup (ipwho.is: real
// CORS headers even on failures). Geography is decoration, so a flaky
// third party must not delay boot or banner errors -- this is the
// client's one deliberately quiet catch. The result is cached in
// localStorage for a day, and a FAILED lookup backs off an hour (stamped
// BEFORE the attempt flies), so a throttled or down service gets one
// probe per window, never one per page load.
const GEO_TTL_MS = 24 * 3600 * 1000
const GEO_RETRY_MS = 3600 * 1000
async function locate() {
  try {
    let geo = localStorage.getItem('molecall-geo')
    const at = localStorage.getItem('molecall-geo-at')
    if (!(geo && Date.now() - Date.parse(at) < GEO_TTL_MS)) {
      const tried = localStorage.getItem('molecall-geo-try')
      if (Date.now() - Date.parse(tried) < GEO_RETRY_MS) { return }
      localStorage.setItem('molecall-geo-try', new Date().toISOString())
      const r = await (await fetch('https://ipwho.is/')).json()
      if (!(r.city && r.region_code)) { return } // retry after the backoff
      geo = r.city + ', ' + r.region_code
      localStorage.setItem('molecall-geo', geo)
      localStorage.setItem('molecall-geo-at', new Date().toISOString())
    }
    DEVBLURB = clampblurb(BLURBBASE + ' in ' + geo)
  } catch (e) { /* the blurb just goes without */ }
}
locate()

// the reveal button is a toggle: press = ready, press again = j/k. The
// ready-side label lives in the HTML; armed tracks which side we're on.
const REVEALLABEL = revealbtn.textContent
let armed = false

// whether this device holds a lobby row, per the last sync -- the context
// checkboxes consult it to decide whether a change is a live gesture
let joined = false

// The decode ceremony: at each act boundary within a page view (the deal
// lands; the reveal completes), the fresh secrets resolve left-to-right
// out of glyph noise, Sneakers-style. Reduced-motion folks get the text
// instantly instead; the ceremony is decoration, the text is the content.
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches
const GLYPHS = '#$%&@!?/\\<>[]{}=+*^~ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

// Resolve el's (already-set) text out of glyph noise over ~1.1s -- well
// inside one poll cycle, so the next redraw can't catch it mid-scramble
function decode(el) {
  if (CALM) { return }
  const text = el.textContent
  const t0 = performance.now()
  ;(function frame() {
    const k = Math.ceil((performance.now() - t0) / 1100 * text.length)
    el.textContent = text.slice(0, k) + [...text.slice(k)].map(c =>
      c === ' ' ? ' ' : GLYPHS[Math.floor(Math.random() * GLYPHS.length)])
      .join('')
    if (k < text.length) { requestAnimationFrame(frame) }
  })()
}

// the name survives refreshes: prefilled from the last successful join
const nameField = joinform.elements['name']
nameField.value = localStorage.getItem('molecall-name') ?? ''

// the context claims survive refreshes too: restored here at load, saved
// on every change. Pre-join a change just stages what the join will send;
// once joined (the one if below) it also updates your lobby row live --
// the location draw doesn't read the rows' claims until the deal, so the
// boxes stay hot until then.
const savedclaims =
  JSON.parse(localStorage.getItem('molecall-contexts') ?? '[]')
contextFields.forEach(f => { f.checked = savedclaims.includes(f.value) })
contextFields.forEach(f => f.addEventListener('change', async () => {
  const contexts = contextFields.filter(x => x.checked).map(x => x.value)
  localStorage.setItem('molecall-contexts', JSON.stringify(contexts))
  if (joined) {
    await postjson('/api/contexts', { device: DEVICE, contexts })
    sync()
  }
}))

// Live validation, tauction-style: JOIN grays until the field holds a
// usable name (no maxlength -- you can type past the 20-character cap,
// but the excess characters burn red and JOIN stays gray; the server's
// longname assert is the backstop). The field's glyphs render in the
// namemirror behind the transparent input, split so exactly the
// characters beyond the trimmed 20 wear the red.
const namemirror = document.getElementById('namemirror')
function validate() {
  const raw = nameField.value
  const name = raw.trim()
  joinbtn.disabled = name === '' || name.length > 20
  const lead = raw.length - raw.trimStart().length
  const cut = name.length > 20 ? lead + 20 : raw.length
  namemirror.replaceChildren(
    document.createTextNode(raw.slice(0, cut)),
    Object.assign(document.createElement('span'),
                  { className: 'over', textContent: raw.slice(cut) }))
  namemirror.scrollLeft = nameField.scrollLeft
}
nameField.addEventListener('input', validate)
nameField.addEventListener('scroll',
  () => { namemirror.scrollLeft = nameField.scrollLeft })
validate() // the prefilled name counts too

async function getjson(path) {
  const resp = await fetch(path)
  if (!resp.ok) { throw new Error(`${path} -> HTTP ${resp.status}`) }
  return resp.json()
}

// POSTs are user gestures so failure is loud (the poll just throws
// quietly). The server refuses in codes ({code, ...args}); stringles'
// refusalCopy table turns them into copy, and its fallbackRefusal covers
// codeless failures (network burps, true bugs).
async function postjson(path, obj) {
  const resp = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ slug: SLUG, ...obj }),
  })
  if (!resp.ok) {
    const r = await resp.json().catch(() => ({}))
    alert(refusalCopy[r.code]?.(r) ?? fallbackRefusal)
    throw new Error(`${path} -> HTTP ${resp.status}`)
  }
}

// One lobby row: the star (gold = you, grey = anyone else), the player's
// name, the status region ("ready to reveal" during the ceremony, the role
// in the finale, with the mole's row highlighted), and the x for pruning.
// The x posts the row's RID, a stable server-minted id, so a stale screen
// can never prune the wrong player; it hides once the game starts (the
// lobby freezes at the deal; the server refuses anyway).
function lobbyrow(p, row, state) {
  const star = document.createElement('span')
  star.className = 'tu'
  star.textContent = '★'
  star.classList.toggle('selected', state.you === row)
  const status = document.createElement('span')
  status.className = 'status'
  status.textContent = p.role !== undefined ? p.role
                     : p.ready              ? readyCopy
                     :                        ''
  const x = document.createElement('button')
  x.type = 'button'
  x.className = 'x'
  x.textContent = '×'
  x.hidden = state.g > 0 // the lobby freezes once the game starts
  x.onclick = async () => {
    await postjson('/api/remove', { rid: p.rid })
    sync()
  }
  const div = document.createElement('div')
  div.classList.toggle('mole', p.mole === true)
  div.append(star, p.name, status, x)
  return div
}

// The first sync after a page load announces itself (fresh=1): that's the
// moment the server expires this device's look at any finale
let fresh = '1'

// which act of the game this page view last saw, for the decode ceremony
let lastact = ''

// Redraw everything from the server's state -- the one render path, run on
// load, after every gesture, and on a poll so the lobby grows live
async function sync() {
  const state =
    await getjson(`/api/state?device=${DEVICE}&slug=${SLUG}&fresh=${fresh}`)
  fresh = '0'
  const role  = state.role
  const mine  = state.you === null ? null : state.lobby[state.you-1]
  joined = mine !== null
  const live  = state.g > 0 && !state.revealed // a deal awaiting its reveal
  const startable = mine !== null && state.g === 0 // joined, no deal yet
  const joinable = mine === null && state.g === 0
  lobbyEl.replaceChildren(
    ...state.lobby.map((p, i) => lobbyrow(p, i+1, state)))
  // an unjoined visitor gets exactly one of: the join form (world still
  // forming) or the sorry-you-missed-it notice, which takes over the
  // status card's slot (a bystander has no readout, their status IS the
  // bad news)
  const lockedout = mine === null && state.g > 0
  joinform.hidden   = !joinable
  // the context boxes gray only once the game is dealt: until then a
  // change still counts (see the change listener above)
  contextFields.forEach(field => { field.disabled = state.g > 0 })
  missed.hidden     = !lockedout
  rolebox.hidden    = lockedout
  // once dealt, the lobby IS the deal, so joined + live means you're in it
  revealbtn.hidden  = !(live && mine !== null)
  // the force-reveal link is hot for ANYONE whenever a game is live --
  // it's the break-glass for a table whose players wandered off, so the
  // people left in the room (not dealt in, by definition, in the worst
  // case) must be able to pull it. It's woven into the instructions
  // prose, so outside live games it grays inert rather than hiding.
  forcelink.classList.toggle('moot', !live)
  // the abort attribution rides right above the roster in the finale:
  // the aborter's lobby name, or someone-on-their-device-blurb
  abortEl.hidden = state.aborter === null
  abortEl.textContent = state.aborter === null ? ''
    : abortCopy(state.aborter.name ?? someoneOn(state.aborter.blurb))
  starthdr.hidden   = !startable
  startbtn.hidden   = !startable
  startbtn.disabled = false // clears the transient double-tap guard
  validate() // ditto for JOIN, whose gray also tracks the name field
  armed = mine !== null && mine.ready
  revealbtn.textContent = armed ? jkCopy : REVEALLABEL
  revealbtn.disabled = false // clears the transient double-tap guard
  // the h1 cursor's blink states: once the ceremony has any press in,
  // every holdout gets the normal blink (you're one of several being
  // waited on) and the LAST holdout gets the fast one (the whole table
  // waits on YOU). The 3-blink page-load flourish lives in style.css.
  const holdouts = state.lobby.filter(p => !p.ready)
  const owing = live && mine !== null && !mine.ready
  document.body.classList.toggle('waiting',
    owing && holdouts.length < state.lobby.length && holdouts.length > 1)
  document.body.classList.toggle('urgent', owing && holdouts.length === 1)
  // the secret readout: blank em-dashes until you're dealt in (the
  // location starts blank!), your dealt role once the game is on, and in
  // the finale the mole finally gets the real location
  const r = role === null
    ? { i: blankMark, n: blankMark, g: blankMark,
        loc: blankMark, role: blankMark }
    : role
  rolebox.innerHTML = `
    <strong>player</strong>: <span class="v">${r.i} of ${r.n} (game ${r.g})</span><br>
    <strong>location</strong>: <span class="v">${r.loc}</span><br>
    <strong>role</strong>: <span class="v">${r.role}</span>
  `
  // the decode ceremony fires when this page view crosses an act boundary
  // and there are secrets to resolve: the readout values and, at the
  // finale, every row's role
  const act = `${state.g}:${state.revealed}`
  if (act !== lastact && role !== null) {
    for (const el of [...rolebox.querySelectorAll('.v'),
                      ...lobbyEl.querySelectorAll('.status')]) {
      decode(el)
    }
  }
  lastact = act
  dashboard.style.display = 'block' // unhide dashboard after fetching state
}

sync()
setInterval(sync, 2000)

// The missed card's escape hatch: hop to the world named in the slug box.
// The box is live-constrained, tauction-style: the sanitizer rewrites
// charset only, so an illegal character just never lands (one input
// listener covers typing and pasting alike), and GO grays while the box
// is empty. No pattern/required attributes, so the browser's own
// validation bubbles -- English we don't author -- never speak.
const slugField = slugform.elements['slug']
const gobtn = document.getElementById('slug-go')
const sanSlug = (s) => s.replace(/[^A-Za-z0-9_-]/g, '')
function validateslug() {
  const v = sanSlug(slugField.value)
  if (v !== slugField.value) { slugField.value = v } // rewrite only when
                              // dirty, else every keystroke jolts the caret
  gobtn.disabled = v === ''
}
slugField.addEventListener('input', validateslug)
validateslug() // the box starts empty, but derive that like validate() does

slugform.onsubmit = (e) => {
  e.preventDefault() // no GET submit; the slug becomes the path itself
  const slug = slugField.value
  if (slug === '') {
    alert(typedNoSlug) // a grerror: the gray GO should make this unreachable
    return
  }
  location.assign('/' + slug)
}

joinform.onsubmit = async function(e) {
  e.preventDefault() // stop form submission from refreshing the page
  const name = nameField.value.trim()
  if (name === '') {
    alert(typedNothing) // a grerror: the gray JOIN should make this unreachable
    return
  }
  joinbtn.disabled = true // instantly, so a double-tap can't double-join
  const contexts = new FormData(joinform).getAll('contexts')
  await postjson('/api/join', { name, device: DEVICE, contexts })
  localStorage.setItem('molecall-name', name)
  sync()
}

// the break-glass link in the instructions: end the game now, exposing
// everyone's roles, the wanderer's included
forcelink.onclick = async (e) => {
  e.preventDefault() // it's a link, but its job is a POST
  if (!confirm(forceConfirm)) { return }
  await postjson('/api/forcereveal', { device: DEVICE, blurb: DEVBLURB })
  sync()
}

startbtn.onclick = async () => {
  startbtn.disabled = true // instantly, so a double-tap can't deal twice
  await postjson('/api/start', { device: DEVICE })
  sync()
}

revealbtn.onclick = async () => {
  revealbtn.disabled = true // instantly, so a double-tap can't double-post
  await postjson(armed ? '/api/unreveal' : '/api/reveal', { device: DEVICE })
  sync()
}
