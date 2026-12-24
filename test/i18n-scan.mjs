// Finds user-facing text hard-coded in React source. Syntax-aware without a
// parser dependency: esbuild compiles TSX to plain JS first, so comments are
// gone, JSX text and attributes become ordinary string literals, and every
// spelling ({'x'}, multiline JSX, aria-label="x", props ?? 'x') looks alike.
import { transformSync } from 'esbuild'

// Attributes whose value a person or a screen reader receives.
const NAMED = /^(?:aria-label|aria-roledescription|aria-valuetext|aria-placeholder|aria-description|title|alt|placeholder|label)$/

// Split compiled JS into string literals (with offsets) and code.
function literals(js) {
  const out = []
  for (let i = 0; i < js.length; i++) {
    const q = js[i]
    if (q !== '"' && q !== "'" && q !== '`') continue
    let j = i + 1, text = ''
    while (j < js.length && js[j] !== q) {
      if (js[j] === '\\') { text += js[j + 1]; j += 2; continue }
      if (q === '`' && js[j] === '$' && js[j + 1] === '{') {
        // a template's ${…}: keep the text around it, skip the expression
        let depth = 1; j += 2; text += ' '
        while (j < js.length && depth) { if (js[j] === '{') depth++; else if (js[j] === '}') depth--; j++ }
        continue
      }
      text += js[j++]
    }
    out.push({ start: i, end: j + 1, text })
    i = j
  }
  return out
}

// Natural language: two plain words in a row, or any non-ASCII letter.
const prose = (s) => /[^\x00-\x7F]/u.test(s) && /\p{L}/u.test(s)
  || /(?:^|\s)[A-Za-z]{2,}[.,!?:]?\s+[A-Za-z]{2,}[.,!?:]?(?=\s|$)/.test(s)

// A call whose message is for developers, not for the page.
const DEV = /(?:console\.\w+|reportFailure|reportError|Error)$/

export function scan(source, file = 'input.tsx') {
  const js = transformSync(source, {
    loader: file.endsWith('x') ? 'tsx' : 'ts', jsx: 'transform', format: 'esm', minifyWhitespace: true, legalComments: 'none', charset: 'utf8',
  }).code
  const lits = literals(js)
  // the code with every literal blanked, so brackets can be counted safely
  let code = js
  for (const l of lits) code = code.slice(0, l.start + 1) + '_'.repeat(l.end - l.start - 2) + code.slice(l.end - 1)
  // the innermost open bracket around `pos`, and which argument `pos` is in it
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
  const indexed = (l) => code[l.start - 1] === '[' && code[l.end] === ']'
  const offenders = new Set()
  for (const lit of lits) {
    if (lit.start === 0 && code[lit.end] === ';') continue // "use client"
    const around = enclosing(lit.start)
    if (around.ch === '(' && DEV.test(around.callee)) continue
    if (code[lit.end] === ':') continue // a key; named keys are checked below
    if (prose(lit.text)) offenders.add(lit.text)
    // a lone word as a JSX child: createElement(tag, props, "Word")
    else if (/^\s*\p{L}{2,}\s*$/u.test(lit.text) && around.ch === '(' && /createElement$/.test(around.callee) && around.arg >= 2
      && /[,(]\s*$/.test(code.slice(0, lit.start)) && /^\s*[,)]/.test(code.slice(lit.end))) {
      offenders.add(lit.text)
    }
  }
  // a named attribute ("aria-label": … or title: …): every literal in its
  // value counts, even a single word behind ?? or ||
  for (const key of code.matchAll(/[{,]\s*(?:("_*")|([A-Za-z_$][\w$]*))\s*:/g)) {
    const at = key.index + key[0].length
    const name = key[1] ? lits.find((l) => l.start === key.index + key[0].indexOf('"')).text : key[2]
    if (!NAMED.test(name)) continue
    let depth = 0, end = at
    for (; end < code.length; end++) {
      const ch = code[end]
      if ('([{'.includes(ch)) depth++
      else if (')]}'.includes(ch)) { if (!depth--) break }
      else if (ch === ',' && !depth) break
    }
    for (const inner of lits) {
      if (inner.start >= at && inner.end <= end && /\p{L}/u.test(inner.text) && !indexed(inner)) offenders.add(inner.text)
    }
  }
  return [...offenders]
}
