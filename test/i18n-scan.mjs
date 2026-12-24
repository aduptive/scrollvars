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
const MARKUP = /^(?:className|class|role|style|id|type|rel|key|href|src|htmlFor|__html|data-[\w-]+|aria-(?:hidden|live|pressed|expanded|controls|current|atomic|haspopup))$/
// Calls whose string arguments are for developers or the DOM, not the page.
const NOT_TEXT = /(?:\bconsole\.\w+|\breportFailure|\breportError|\bError|\.querySelector(?:All)?|\.matches|\.closest|\.getElementById|\.setProperty|\.getPropertyValue|\.removeProperty|\.(?:add|remove)EventListener|\bmatchMedia|classList\.(?:add|remove|toggle|contains))$/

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
          if (ch === '"' || ch === "'" || ch === '`') { j = read(j, record); continue }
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

// Natural language anywhere: words separated by spaces, or a non-ASCII letter.
// A string with braces, semicolons or `=` is code or CSS (an inline script,
// a media query); in a JSX child or an accessible name it is still caught.
const prose = (s) => /[^\x00-\x7F]/u.test(s) && /\p{L}/u.test(s)
  || !/[{};=]/.test(s) && /\p{L}[.,!?:;'’")]*\s+[('"‘]*\p{L}/u.test(s)
const lettered = (s) => /\p{L}/u.test(s)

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
  // obj['key'] is a lookup; ['a', 'b'] after an operator is an array of values
  const indexed = (l) => {
    const e = enclosing(l.start)
    return e.ch === '[' && /[\w$)\]]$/.test(code.slice(0, e.at))
  }
  // dir === 'rtl', case 'x':, typeof v === 'string': compared, never shown
  const compared = (l) => /(?:[=!]==?|\bcase)$/.test(code.slice(Math.max(0, l.start - 5), l.start))
    || /^[=!]==?/.test(code.slice(l.end, l.end + 3))
  // inside a JSX child: climb grouping parens, arrays and template
  // interpolations up to createElement(tag, props, ...children)
  const inChild = (l) => {
    let e = enclosing(l.start)
    while (e.at > 0 && (e.ch === '[' || e.ch === '(' && /(?:^|[^\w$\])])$/.test(code.slice(0, e.at)) || e.ch === '{' && code[e.at - 1] === '$')) {
      e = enclosing(e.at)
    }
    return e.ch === '(' && /createElement$/.test(e.callee) && e.arg >= 2
  }

  const offenders = new Set()
  const markup = new Set()
  const flag = (l) => { if (lettered(l.text) && !indexed(l) && !isKey(l) && !compared(l)) offenders.add(l.text) }
  // object keys: named attributes flag every lettered literal in their value,
  // markup attributes exempt theirs from the prose check
  for (const key of code.matchAll(/[{,]\s*(?:("_*")|([A-Za-z_$][\w$]*))\s*:/g)) {
    const at = key.index + key[0].length
    const name = key[1] ? lits.find((l) => l.start === key.index + key[0].indexOf('"')).text : key[2]
    const end = valueEnd(at)
    const inside = lits.filter((l) => l.start >= at && l.end <= end)
    if (MARKUP.test(name)) for (const l of inside) markup.add(l)
    else if (NAMED.test(name)) inside.forEach(flag)
  }
  // el.setAttribute('aria-label', …) and el.textContent = …
  for (const call of code.matchAll(/setAttribute\(("_*"),/g)) {
    const name = lits.find((l) => l.start === call.index + 13)
    if (NAMED.test(name.text)) lits.filter((l) => l.start > name.end && l.end <= valueEnd(name.end + 1)).forEach(flag)
  }
  for (const set of code.matchAll(/\.(?:textContent|innerText|innerHTML)=/g)) {
    const at = set.index + set[0].length
    lits.filter((l) => l.start >= at && l.end <= valueEnd(at)).forEach(flag)
  }
  for (const lit of lits) {
    if (lit.start === 0 && code[lit.end] === ';') continue // "use client"
    if (markup.has(lit) || isKey(lit) || indexed(lit) || compared(lit)) continue
    const around = enclosing(lit.start)
    if (around.ch === '(' && NOT_TEXT.test(around.callee)) continue
    if (prose(lit.text) || inChild(lit)) flag(lit)
  }
  return [...offenders]
}
