// UI quals: the real page, real stylesheet, and real client.js in headless
// Chrome (via CDP over Node's built-in WebSocket -- no dependencies)
// against a real server on an ephemeral port.
// Run: node quals/ui-quals.js   (part of npm run quals; needs Chrome)
//
// These exist because the join field's mirror trick -- the namemirror
// renders the glyphs behind a transparent-text input so the characters
// past the name cap can burn red individually -- regressed once already:
// the input's translucent background sat ABOVE the mirror and washed
// every typed glyph to half brightness.

'use strict'
const assert = require('node:assert')
const { spawn } = require('node:child_process')

const app = require('../server.js')
const srv = app.listen(0)
const base = `http://localhost:${srv.address().port}`

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const chrome = spawn(CHROME, [
  '--headless', '--disable-gpu', '--remote-debugging-port=0',
  '--no-first-run', '--user-data-dir=/tmp/molecall-ui-quals-' + Date.now(),
])

let wsurl = null
chrome.stderr.on('data', (d) => {
  const m = String(d).match(/DevTools listening on (ws:\/\/\S+)/)
  if (m && !wsurl) { wsurl = m[1]; main().catch(fail) }
})
function fail(e) {
  console.error(e)
  chrome.kill()
  process.exit(1)
}

let seq = 0
let ws = null
const pending = new Map()
const events = []
function send(method, params = {}, sessionId = undefined) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params, sessionId }))
  })
}
function waitFor(method) {
  return new Promise((resolve) => events.push({ method, resolve }))
}

async function main() {
  ws = new WebSocket(wsurl)
  await new Promise((r) => { ws.onopen = r })
  ws.onmessage = (msg) => {
    const m = JSON.parse(msg.data)
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id)
      pending.delete(m.id)
      m.error ? reject(new Error(m.error.message)) : resolve(m.result)
    }
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].method === m.method) {
        events[i].resolve(m.params)
        events.splice(i, 1)
      }
    }
  }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget',
                                   { targetId, flatten: true })
  await send('Page.enable', {}, sessionId)
  const loaded = waitFor('Page.loadEventFired')
  await send('Page.navigate', { url: base + '/' }, sessionId)
  await loaded
  await new Promise((r) => setTimeout(r, 600)) // font + first sync

  // In-page evaluation returning a JSON value
  async function evl(expression) {
    const res = await send('Runtime.evaluate',
                           { expression, returnByValue: true }, sessionId)
    assert.equal(res.exceptionDetails, undefined,
                 res.exceptionDetails?.exception?.description)
    return res.result.value
  }

  // --------------------------------------------------------------------------
  // Qual U1: Nothing translucent may sit above the mirror's glyphs.
  // Replicata: the regression: input { background: rgba(0,0,0,.5) } over
  // the namemirror dimmed every typed character to half brightness.
  // Expectata: the input's background is fully transparent (its dark wash
  // lives on the wrap, BELOW the mirror), its text is transparent (the
  // mirror is the renderer), and the mirror's ink is full phosphor.
  {
    const r = await evl(`(() => {
      const wrap = document.getElementById('namewrap')
      const input = wrap.querySelector('input')
      const mirror = document.getElementById('namemirror')
      return { inputbg: getComputedStyle(input).backgroundColor,
               inputink: getComputedStyle(input).color,
               wrapbg: getComputedStyle(wrap).backgroundColor,
               mirrorink: getComputedStyle(mirror).color }
    })()`)
    assert.equal(r.inputbg, 'rgba(0, 0, 0, 0)')
    assert.equal(r.inputink, 'rgba(0, 0, 0, 0)')
    assert.notEqual(r.wrapbg, 'rgba(0, 0, 0, 0)') // the wash lives here
    assert.equal(r.mirrorink, 'rgb(51, 255, 51)') // full --phos, undimmed
  }

  // --------------------------------------------------------------------------
  // Qual U2: The mirror moves in metric lockstep with the input. If these
  // ever drift, the mirror's glyphs slide out from under the caret.
  // Replicata: compare every metric that positions a glyph.
  // Expectata: font, size, line height, padding, and border widths agree.
  {
    const r = await evl(`(() => {
      const pick = (el) => {
        const s = getComputedStyle(el)
        return [s.fontFamily, s.fontSize, s.lineHeight,
                s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft,
                s.borderTopWidth, s.borderRightWidth,
                s.borderBottomWidth, s.borderLeftWidth].join('|')
      }
      return { input: pick(document.querySelector('#namewrap input')),
               mirror: pick(document.getElementById('namemirror')) }
    })()`)
    assert.equal(r.input, r.mirror)
  }

  // --------------------------------------------------------------------------
  // Qual U3: Live join validation. JOIN grays for a blank or overlong
  // name, and exactly the characters past the trimmed 20 wear the red.
  // Replicata: poke the field with blank, overlong (with a leading space,
  // the tricky case), and valid names.
  // Expectata: gray/gray/hot, and the red span holds exactly the excess.
  {
    const r = await evl(`(() => {
      const i = document.querySelector('#namewrap input')
      const b = document.getElementById('submit-join')
      const m = document.getElementById('namemirror')
      const poke = (v) => { i.value = v; i.dispatchEvent(new Event('input')) }
      poke('')
      const blank = { gray: b.disabled, red: m.querySelector('.over').textContent }
      poke(' Bartholomew Molesworth III') // leading space + 26 letters
      const over = { gray: b.disabled, red: m.querySelector('.over').textContent }
      poke('Danny')
      const ok = { gray: b.disabled, red: m.querySelector('.over').textContent }
      return { blank, over, ok }
    })()`)
    assert.deepEqual(r.blank, { gray: true, red: '' })
    assert.deepEqual(r.over, { gray: true, red: 'th III' })
    assert.deepEqual(r.ok, { gray: false, red: '' })
  }

  // --------------------------------------------------------------------------
  // Qual U4: Every refusal code the server can emit has copy in
  // stringles' refusalCopy table -- no refusal may fall through to the
  // race-condition fallback just because a code went unmapped.
  // Replicata: regex the codes out of server.js's assert lines; compare
  // with the table the page actually loaded.
  // Expectata: refusalCopy covers every code, and each entry is callable.
  {
    const fs = require('node:fs')
    const src = fs.readFileSync(require.resolve('../server.js'), 'utf8')
    const codes = new Set()
    for (const line of src.split('\n')) {
      if (!line.includes('assert(')) { continue }
      const m = line.match(/'([a-z]+)'(?:,\s*\{[^}]*\})?\)/)
      if (m) { codes.add(m[1]) }
    }
    assert.ok(codes.size >= 15, `found only ${codes.size} codes in server.js`)
    const covered = await evl(
      `Object.keys(refusalCopy).filter(k => typeof refusalCopy[k]({}) === 'string')`)
    for (const code of codes) {
      assert.ok(covered.includes(code), `refusalCopy lacks ${code}`)
    }
  }

  // --------------------------------------------------------------------------
  // Qual U5: The AI-art disclosure (dreev's exact copy) rides the image's
  // bottom-right corner in bright red -- outside the img's green-wash
  // filter, so the red stays red.
  // Replicata: inspect the disclosure span.
  // Expectata: exact copy, absolute-positioned in a wrap that holds the
  // image, pure red ink.
  {
    const r = await evl(`(() => {
      const d = document.getElementById('artdisclosure')
      const s = getComputedStyle(d)
      return { text: d.textContent, pos: s.position, color: s.color,
               withimg: d.parentElement.querySelector('img') !== null }
    })()`)
    assert.equal(r.text,
      'Disclosure: This image (but none of the surrounding words) is AI slop')
    assert.equal(r.pos, 'absolute')
    assert.equal(r.color, 'rgb(255, 0, 0)')
    assert.ok(r.withimg)
  }

  // --------------------------------------------------------------------------
  // Qual U6: The cursor's three blink states: 3 blinks at page load just
  // for fun, then steady; a normal infinite blink while the ceremony is
  // underway and you're one of several holdouts (body.waiting); a FAST
  // infinite blink when the whole table waits on you alone (body.urgent).
  // All three share the one animation -- the classes only widen the count
  // or shorten the period -- so state changes never restart the blink.
  // Replicata: read the ::after animation under each body class.
  // Expectata: 3@1.1s at rest, infinite@1.1s waiting, infinite@0.35s
  // urgent.
  {
    const r = await evl(`(() => {
      const h = document.querySelector('h1')
      const pick = () => {
        const s = getComputedStyle(h, '::after')
        return s.animationIterationCount + '@' + s.animationDuration
      }
      const base = pick()
      document.body.classList.add('waiting')
      const waiting = pick()
      document.body.classList.remove('waiting')
      document.body.classList.add('urgent')
      const urgent = pick()
      document.body.classList.remove('urgent')
      return { base, waiting, urgent }
    })()`)
    assert.deepEqual(r, { base: '3@1.1s', waiting: 'infinite@1.1s',
                          urgent: 'infinite@0.35s' })
  }

  // --------------------------------------------------------------------------
  // Qual U7: The inline context checkboxes join the player, not the page.
  // Replicata: inspect both TO-DO replacements, check only Beeminder, type a
  // valid name, intercept the join POST, and submit the real form handler.
  // Expectata: the controls are checkboxes with the database's exact context
  // values; the payload includes the checked value and excludes the other.
  {
    const r = await evl(`(() => {
      const boxes = [...document.querySelectorAll('input[name="contexts"]')]
      boxes.find(x => x.value === 'beeminder').checked = true
      document.querySelector('#namewrap input').value = 'Context Qual'
      let body = null
      const realfetch = window.fetch
      window.fetch = (path, options) => {
        if (path === '/join') {
          body = JSON.parse(options.body)
          return new Promise(() => {})
        }
        return realfetch(path, options)
      }
      document.getElementById('joinform').requestSubmit()
      window.fetch = realfetch
      return { types: boxes.map(x => x.type),
               values: boxes.map(x => x.value).sort(), body }
    })()`)
    assert.deepEqual(r.types, ['checkbox', 'checkbox'])
    assert.deepEqual(r.values, ['beeminder', 'soule-reeves'])
    assert.deepEqual(r.body.contexts, ['beeminder'])
  }

  // --------------------------------------------------------------------------
  // Qual U8: A context checkbox never wraps away from the phrase it qualifies.
  // Replicata: render at the page's normal narrow measure and inspect the
  // phrase/control groups; Beeminder's box used to orphan onto the next line.
  // Expectata: each checkbox is nested in one non-wrapping label.
  {
    const r = await evl(`[...document.querySelectorAll(
      'input[name="contexts"]'
    )].map(x => ({ parent: x.parentElement.tagName,
                  wrap: getComputedStyle(x.parentElement).whiteSpace }))`)
    assert.deepEqual(r, [
      { parent: 'LABEL', wrap: 'nowrap' },
      { parent: 'LABEL', wrap: 'nowrap' },
    ])
  }

  chrome.kill()
  srv.close()
  console.log('all ui quals green')
  process.exit(0)
}
