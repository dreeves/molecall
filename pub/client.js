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
// you, the sorry-you-missed-it notice instead), the start button until the
// deal, role-reveal! while you're in a live game, and after the reveal
// just the results, until a reload or the next cohort's joins. Every
// visibility is one boolean of server state; there are no modes.
// The h1's block cursor blinks only when everyone's waiting on YOU: you're
// the one player at the table who hasn't pressed role-reveal yet.

const dashboard = document.getElementById('dashboard')
const lobbyEl   = document.getElementById('lobby')
const rolebox   = document.getElementById('rolebox')
const missed    = document.getElementById('missed')
const joinform  = document.getElementById('joinform')
const startbtn  = document.getElementById('startbtn')
const starthdr  = document.getElementById('starthdr')
const revealbtn = document.getElementById('revealbtn')

if (localStorage.getItem('molecall-device') === null) {
  localStorage.setItem('molecall-device', crypto.randomUUID())
}
const DEVICE = localStorage.getItem('molecall-device')

// the reveal button is a toggle: press = ready, press again = j/k. The
// ready-side label lives in the HTML; armed tracks which side we're on.
const REVEALLABEL = revealbtn.textContent
let armed = false

// the name survives refreshes: prefilled from the last successful join
joinform.elements['name'].value =
  localStorage.getItem('molecall-name') ?? ''

async function getjson(path) {
  const resp = await fetch(path)
  if (!resp.ok) { throw new Error(`${path} -> HTTP ${resp.status}`) }
  return resp.json()
}

// POSTs are user gestures so failure is loud (the poll just throws quietly)
async function postjson(path, obj) {
  const resp = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(obj),
  })
  if (!resp.ok) {
    alert("Race condition. Exciting! You shouldn't normally see this but you clicked JOIN a split second too late and the game had already started without you. Womp womp.")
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
                     : p.ready              ? 'ready to reveal'
                     :                        ''
  const x = document.createElement('button')
  x.type = 'button'
  x.className = 'x'
  x.textContent = '×'
  x.hidden = state.g > 0 // the lobby freezes once the game starts
  x.onclick = async () => {
    await postjson('/remove', { rid: p.rid })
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

// Redraw everything from the server's state -- the one render path, run on
// load, after every gesture, and on a poll so the lobby grows live
async function sync() {
  const state = await getjson(`/state?device=${DEVICE}&fresh=${fresh}`)
  fresh = '0'
  const role  = state.role
  const mine  = state.you === null ? null : state.lobby[state.you-1]
  const live  = state.g > 0 && !state.revealed // a deal awaiting its reveal
  const startable = mine !== null && state.g === 0 // joined, no deal yet
  lobbyEl.replaceChildren(
    ...state.lobby.map((p, i) => lobbyrow(p, i+1, state)))
  // an unjoined visitor gets exactly one of: the join form (world still
  // forming) or the sorry-you-missed-it notice (game already dealt)
  joinform.hidden   = mine !== null || state.g > 0
  missed.hidden     = mine !== null || state.g === 0
  // once dealt, the lobby IS the deal, so joined + live means you're in it
  revealbtn.hidden  = !(live && mine !== null)
  starthdr.hidden   = !startable
  startbtn.hidden   = !startable
  startbtn.disabled = false // clears the transient double-tap guard
  armed = mine !== null && mine.ready
  // the label below is the human's exact copy for the pressed side
  revealbtn.textContent = armed ? 'j/k not ready to reveal' : REVEALLABEL
  revealbtn.disabled = false // clears the transient double-tap guard
  // the h1 cursor blinks only when the whole table waits on YOU: everyone
  // else at the table has pressed role-reveal and you haven't
  const holdouts = state.lobby.filter(p => !p.ready)
  document.body.classList.toggle('waiting',
    live && mine !== null && !mine.ready && holdouts.length === 1)
  // the secret readout: blank em-dashes until you're dealt in (the
  // location starts blank!), your dealt role once the game is on, and in
  // the finale the mole finally gets the real location
  const r = role === null
    ? { i: '—', n: '—', g: '—', loc: '—', role: '—' }
    : role
  rolebox.innerHTML = `
    <strong>player</strong>: ${r.i} of ${r.n} (game ${r.g})<br>
    <strong>location</strong>: ${r.loc}<br>
    <strong>role</strong>: ${r.role}
  `
  dashboard.style.display = 'block' // unhide dashboard after fetching state
}

sync()
setInterval(sync, 2000)

joinform.onsubmit = async function(e) {
  e.preventDefault() // stop form submission from refreshing the page
  const name = joinform.elements['name'].value.trim()
  if (name === '') {
    alert('ERROR1002: type your name first')
    return
  }
  await postjson('/join', { name, device: DEVICE })
  localStorage.setItem('molecall-name', name)
  sync()
}

// the break-glass link in the instructions: end the game now, exposing
// everyone's roles, the wanderer's included
document.getElementById('forcereveal').onclick = async (e) => {
  e.preventDefault() // it's a link, but its job is a POST
  if (!confirm('This kills the current game. Are you sure?')) { return }
  await postjson('/forcereveal', { device: DEVICE })
  sync()
}

startbtn.onclick = async () => {
  startbtn.disabled = true // instantly, so a double-tap can't deal twice
  await postjson('/start', { device: DEVICE })
  sync()
}

revealbtn.onclick = async () => {
  revealbtn.disabled = true // instantly, so a double-tap can't double-post
  await postjson(armed ? '/unreveal' : '/reveal', { device: DEVICE })
  sync()
}
