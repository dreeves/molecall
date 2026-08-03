// All UI/microcopy that client.js generates
// See also static copy in index.html
// Errors have numbers if we don't expect the user to ever see them.
// https://blog.beeminder.com/grerrors
//
// The server sends no user-visible English: it refuses in CODES
// ({ code, ...args }; see the asserts in server.js) and the refusalCopy
// table at the bottom turns them into copy. The quals assert codes, never
// copy, so edits here never break them.

// The row status line while a player waits for others to reveal
const readyCopy = 'ready to reveal'
// Buttoncopy for toggling the role-reveal button, if you pressed it by accident
const jkCopy = `j/k not ready to reveal`
// The force-reveal confirmation
const forceConfirm = `This kills the current game. Are you sure?`
// The abort attribution above the finale roster (dreev's copy): a lobby
// name if the forcer was in the game, else someoneOn(their device blurb)
const abortCopy = (name) => `Game aborted by ${name}:`
// "someone on Mac Chrome en-US in Portland, OR" -- the blurb is the
// forcing device's self-description, minted in client.js
const someoneOn = (blurb) => `someone on ${blurb}`
// The blurb's fallback when even the user-agent yields nothing
const mysteryDevice = 'mystery device'
const blankMark = '――' // eg, "location: --, role: --" etc

const typedNothing = `ERROR1002: You managed to submit a blank name?`
const typedNoSlug = `ERROR1003: You managed to submit a blank slug?`

// The fallback for refusals bearing no code -- network burps, true bugs
const fallbackRefusal = 
`ERROR756: Some kind of race condition? No idea why you're seeing this, please tell dreev.`

// The refusal table: server code -> copy, every entry an arrow function
// over the refusal object (args like r.name ride along with the code).
const refusalCopy = {
gameinprogress:  (r) => `You clicked Join a split-second too late and the game had already started without you. Womp womp.`,
nametaken:       (r) => `The name "${r.name}" is already taken`,
lobbyfull:       (r) => `This game has reached its 12-player cap`,
contextsfrozen:  (r) => `Oops, game started, too late to change that checkbox`,
nodevice:        (r) => `ERROR738: Mystery machine! No UUID? Are you using a real browser?`,
badname:         (r) => `ERROR740: Name "${r.name}" is invalid`,
paddedname:      (r) => `ERROR741: Name has leading/trailing whitespace`,
longname:        (r) => `ERROR742: Name too long`,
alreadyjoined:   (r) => `ERROR743: Are you trying to play this in 2 tabs?`,
lobbyfrozen:     (r) => `ERROR744: No removing people once the game's started`,
norow:           (r) => `ERROR745: Race condition! Two people tried to remove the same player at the same time`,
notdealt:        (r) => `ERROR746: You're somehow pressing role-reveal without being in this game?`,
alreadyready:    (r) => `ERROR747: You somehow pressed role-reveal twice?`,
toolate:         (r) => `ERROR748: You tried to take back your role-reveal but it's too late`,
nopress:         (r) => `ERROR749: You tried to take back a role-reveal that never happened?`,
nogame:          (r) => `ERROR750: You tried to force-reveal but there's no current game`,
alreadyrevealed: (r) => `ERROR751: The roles are already revealed`,
notjoined:       (r) => `ERROR752: You're trying to start a game you're not in?`,
onedeal:         (r) => `ERROR753: The game has already started?`,
badcontexts:     (r) => `ERROR754: Unknown context checkbox?`,
badslug:         (r) => `ERROR755: Invalid URL slug "${r.slug}"`,
// TODO: refusal copy for a force-reveal whose device blurb (the
// self-description stamped on the finale when the forcer isn't in the
// game) is missing or malformed
badblurb:        (r) => `ERROR757: Descriptio machinae deest aut vitiosa est`,
}
