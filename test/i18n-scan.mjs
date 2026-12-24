// Finds user-facing text hard-coded in React source. Syntax-aware without a
// parser dependency: esbuild compiles TSX to minified-whitespace JS first, so
// comments are gone and JSX text, {'expressions'}, multiline children and
// attributes all become ordinary string literals in createElement calls.
// ponytail: a lexer over esbuild output, not a full AST; a value reached only
// through a variable (const t = 'Close'; title={t}) is out of reach.
import { transformSync } from 'esbuild'

// Attributes whose value a person or a screen reader receives.
const NAMED = /^(?:aria-label|aria-roledescription|aria-valuetext|aria-placeholder|aria-description|title|alt|placeholder|label)$/
// Attributes that hold markup tokens, never text for a person.
const MARKUP = /^(?:className|class|role|style|id|type|rel|key|href|src|htmlFor|data-[\w-]+|aria-(?:hidden|live|pressed|expanded|controls|current|atomic|haspopup))$/
// Calls whose string arguments are for developers or the DOM, not the page.
const NOT_TEXT = /(?:console\.\w+|reportFailure|reportError|Error|querySelector(?:All)?|matches|closest|getElementById|setProperty|getPropertyValue|removeProperty|addEventListener|removeEventListener|matchMedia|toggle|contains|add|remove)$/

// A regex literal can only start where an operand is expected.
const REGEX_START = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\breturn|\btypeof|\bcase|\bin|\bof)\s*$/

// Every string or template literal in `js`, with its offsets and text.
function literals(js) {
  const out = []
  // read the literal opened at i; returns the index after its closing quote
  const read = (i, record) => {
    const q = js[i]
    let j = i + 1, text = ''
    while (j < js.length && js[j] !== q) {
      if (js[j] === '\\') { text += js[j + 1]; j += 2; continue }
      if (q === '`' && js[j] === '$' && js[j + 1] === '{') {
        // a template's ${…}: keep the text around it, skip the expression
        let depth = 1
        j += 2
        text += ' '
        while (j < js.length && depth) {
          const ch = js[j]
          if (ch === '"' || ch === "'" || ch === '`') { j = read(j, false); continue }
          if (ch === '{') depth++
          else if (ch === '}') depth--
          j++
        }
        continue
      }
      text += js[j++]
    }
    if (j >= js.length) throw new Error(`i18n-scan: unterminated literal at ${i}`)
    if (record) out.push({ start: i, end: j + 1, text })
    return j + 1
  }
  for (let i = 0; i < js.length; i++) {
    const ch = js[i]
    if (ch === '"' || ch === "'" || ch === '`') { i = read(i, true) - 1; continue }
    if (ch === '/' && REGEX_START.test(js.slice(Math.max(0, i - 8), i))) {
      // skip a regex literal: it may hold a quote (/"/) that is not a string
      let j = i + 1, cls = false
      while (j < js.length && (cls || js[j] !== '/')) {
        if (js[j] === '\\') j++
        else if (js[j] === '[') cls = true
        else if (js[j] === ']') cls = false
        j++
      }
      i = j
    }
  }
  return out
}

// Natural language: two plain words in a row, or any non-ASCII letter.
const prose = (s) => /[^\x00-\x7F]/u.test(s) && /\p{L}/u.test(s)
  || /(?:^|\s)[A-Za-z]{2,}[.,!?:]?\s+[A-Za-z]{2,}[.,!?:]?(?=\s|$)/.test(s)
const word = (s) => /^\s*\p{L}{2,}[.,!?:…]?\s*$/u.test(s)

export function scan(source, file = 'input.tsx') {
  const js = transformSync(source, {
    loader: file.endsWith('x') ? 'tsx' : 'ts', jsx: 'transform', format: 'esm',
    minifyWhitespace: true, legalComments: 'none', charset: 'utf8',
  }).code
  const lits = literals(js)
  // the code with every literal blanked, so brackets can be counted safely
  let code = js
  for (const l of lits) code = code.slice(0, l.start + 1) + '_'.repeat(l.end - l.start - 2) + code.slice(l.end - 1)
  // the innermost open bracket around `pos`, and which argument `pos` is in
  const enclosing = (pos) => {
    let depth = 0, arg = 0
    for (let k = pos - 1; k >= 0; k--) {
      const ch = code[k]
      if (')]}'.includes(ch)) depth++
      else if ('([{'.includes(ch)) { if (!depth--) return { at: k, ch, arg, callee: code.slice(Math.max(0, k - 40), k) } }
      else if (ch === ',' && !depth) arg++
    }
    return { at: -1, ch: '', arg, callee: '' }
  }
  // the end of the value that starts at `from` (next top-level , or close)
  const valueEnd = (from) => {
    let depth = 0, end = from
    for (; end < code.length; end++) {
      const ch = code[end]
      if ('([{'.includes(ch)) depth++
      else if (')]}'.includes(ch)) { if (!depth--) break }
      else if (ch === ',' && !depth) break
    }
    return end
  }
  const isKey = (l) => /[{,]$/.test(code.slice(0, l.start)) && code[l.end] === ':'
  const indexed = (l) => enclosing(l.start).ch === '['

  const offenders = new Set()
  const markup = new Set()
  // object keys: named attributes flag every lettered literal in their value,
  // markup attributes exempt theirs from the prose check
  for (const key of code.matchAll(/[{,]\s*(?:("_*")|([A-Za-z_$][\w$]*))\s*:/g)) {
    const at = key.index + key[0].length
    const name = key[1] ? lits.find((l) => l.start === key.index + key[0].indexOf('"')).text : key[2]
    const end = valueEnd(at)
    const inside = lits.filter((l) => l.start >= at && l.end <= end)
    if (MARKUP.test(name)) for (const l of inside) markup.add(l)
    else if (NAMED.test(name)) for (const l of inside) if (/\p{L}/u.test(l.text) && !indexed(l) && !isKey(l)) offenders.add(l.text)
  }
  // el.setAttribute('aria-label', 'Close')
  for (const call of code.matchAll(/setAttribute\(("_*"),/g)) {
    const name = lits.find((l) => l.start === call.index + 13)
    const value = lits.find((l) => l.start > name.end && l.end <= valueEnd(name.end + 1) + 1)
    if (NAMED.test(name.text) && value && /\p{L}/u.test(value.text)) offenders.add(value.text)
  }
  for (const lit of lits) {
    if (lit.start === 0 && code[lit.end] === ';') continue // "use client"
    if (markup.has(lit) || isKey(lit) || indexed(lit)) continue
    const around = enclosing(lit.start)
    if (around.ch === '(' && NOT_TEXT.test(around.callee)) continue
    if (prose(lit.text)) { offenders.add(lit.text); continue }
    // one word as a JSX child, directly or as a branch: {a ? 'Play' : 'Pause'}, {x ?? 'Close'}
    const before = code.slice(Math.max(0, lit.start - 2), lit.start)
    const after = code.slice(lit.end, lit.end + 2)
    if (word(lit.text) && around.ch === '(' && /createElement$/.test(around.callee) && around.arg >= 2
      && /(?:[,(?:]|\|\||\?\?|&&)$/.test(before) && /^(?:[,):]|\|\||\?\?)/.test(after)) offenders.add(lit.text)
  }
  return [...offenders]
}
