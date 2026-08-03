// All UI/microcopy that client.js generates, one constant per string, so
// every generated word the user can read lives in this one human-owned
// file (a la tauction's stringles.js). Parameterized copy is an arrow
// function. See also static copy in index.html: the join placeholder and
// button labels, the missed-it card, the instructions.
//
// The server sends no user-visible English: it refuses in CODES
// ({ code, ...args }; see the asserts in server.js) and the refusalCopy
// table at the bottom turns them into copy. The quals assert codes, never
// copy, so edits here never break them.

// The empty-name objection, client-side before the wire (dreev's copy)
const typedNothing = 'ERROR1002: type your name first'

// The row status while a player awaits the others' presses (dreev's copy)
const readyCopy = 'ready to reveal'

// The reveal button's pressed side (dreev's copy); its ready side is
// static copy on the button in index.html
const jkCopy = 'j/k not ready to reveal'

// The force-reveal confirm (dreev's copy)
const forceConfirm = 'This kills the current game. Are you sure?'

// The readout's blank value: the game hasn't dealt you anything yet
const blankMark = '—'

// The fallback for refusals bearing no code -- network burps, true bugs
// (dreev's copy)
const fallbackRefusal = "Race condition. Exciting! You shouldn't normally see this but maybe you clicked JOIN a split second too late and the game had already started without you? Womp womp. Or two people just tried to remove the same player at the same time. If neither of those apply, please tell dreev."

// The refusal table: server code -> copy, every entry an arrow function
// over the refusal object (args like r.name ride along with the code).
// TODO: each entry is Latin awaiting dreev's English; the comment above
// each recaps what the refusal means.
const refusalCopy = {
  // the request came with no device uuid (impossible from a real browser)
  nodevice:        (r) => 'Machina ignota!',
  // tried to join while a game is running
  gameinprogress:  (r) => 'Ludus iam geritur!',
  // the name was empty or not text at all
  badname:         (r) => 'Nomen vacuum!',
  // the name had leading/trailing whitespace
  paddedname:      (r) => 'Nomen spatiis inquinatum!',
  // the name was over 40 characters
  longname:        (r) => 'Nomen nimis longum!',
  // someone already joined under that name
  nametaken:       (r) => `Nomen "${r.name}" iam occupatum est!`,
  // this device is already in the lobby (a second tab, say)
  alreadyjoined:   (r) => 'Iam adiunctus es!',
  // the lobby is at its 12-player cap
  lobbyfull:       (r) => 'Plenum est: XII maximum!',
  // pruning is only possible before the game starts
  lobbyfrozen:     (r) => 'Ludo incepto nemo removetur!',
  // that lobby row is already gone (someone else pruned it first)
  norow:           (r) => 'Iam remotus est!',
  // only players dealt into the game can press or unpress role-reveal
  notdealt:        (r) => 'Non ludis!',
  // pressed role-reveal twice
  alreadyready:    (r) => 'Iam paratus es!',
  // the reveal already happened; no taking the press back now
  toolate:         (r) => 'Serum est: partes iam patefactae!',
  // no press of yours to take back
  nopress:         (r) => 'Nihil retrahendum!',
  // no game underway to force-reveal
  nogame:          (r) => 'Nullus ludus geritur!',
  // the roles are already revealed
  alreadyrevealed: (r) => 'Iam patefactum est!',
  // only joined players can start the game
  notjoined:       (r) => 'Primum te adiunge!',
  // the game already started; the next one starts fresh after the reveal
  onedeal:         (r) => 'Ludus iam incepit!',
}
