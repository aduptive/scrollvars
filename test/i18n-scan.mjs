// Finds user-facing text hard-coded in React source. esbuild compiles TSX to
// plain JS (JSX becomes createElement calls, types and comments go away) and
// acorn parses the result, so every literal is judged by where it sits in the
// tree, not by how it is spelled.
// ponytail: out of reach by design: a value reached only through a variable
// (const t = 'Close'; title={t}), and a bare single word passed to a helper
// inside a child (plural(n, 'slides')), which reads like a mode token.
import { parse } from 'acorn'
import { transformSync } from 'esbuild'

// Props and attributes whose value a person or a screen reader receives.
const NAMED = /^(?:aria-(?:label|roledescription|valuetext|placeholder|description|errormessage|braillelabel)|title|alt|placeholder|label|children|value|\w+Label)$/
// Props that hold markup tokens or styles, never text for a person.
const MARKUP = /^(?:className|class|role|style|id|type|rel|key|href|src|htmlFor|name|sandbox|__html|data-[\w-]+|aria-(?:hidden|live|pressed|expanded|controls|current|atomic|haspopup|labelledby|describedby|owns|relevant|disabled|modal|orientation))$/
// Calls whose string arguments are for developers or the DOM, not the page.
const NOT_TEXT = /^(?:console\.\w+|reportFailure|reportError|Error|CSS\.supports|\w+\.(?:querySelector(?:All)?|matches|closest|getElementById|setProperty|getPropertyValue|removeProperty|addEventListener|removeEventListener|getAttribute|removeAttribute|hasAttribute|toggleAttribute|dispatchEvent)|matchMedia|window\.matchMedia|\w+(?:\.\w+)*\.classList\.(?:add|remove|toggle|contains|replace))$/
// DOM properties that put text on the page.
const TEXT_PROP = /^(?:textContent|innerText|innerHTML|outerHTML|title|ariaLabel|placeholder|alt)$/

// Natural language: words separated by spaces, or any non-ASCII letter.
const prose = (s) => /[^\x00-\x7F]/u.test(s) && /\p{L}/u.test(s) || /\p{L}[.,!?:;'’")]*\s+[('"‘{]*\p{L}/u.test(s)
// Code or CSS outside a text position (an inline script, a media query).
const code = (s) => /[{};=]/.test(s) && !/[^\x00-\x7F]/u.test(s)
// A bare token handed to a helper: a mode ('char') looks the same as a
// one-word label ('slides'), so it passes; a separator (' of ') does not.
const word = (s) => /^[A-Za-z][\w-]*$/.test(s)

const nameOf = (node) => {
  if (!node) return ''
  if (node.type === 'Identifier') return node.name
  if (node.type === 'Literal') return String(node.value)
  if (node.type === 'MemberExpression' && !node.computed) {
    const object = nameOf(node.object)
    return object ? `${object}.${node.property.name}` : node.property.name
  }
  if (node.type === 'ThisExpression') return 'this'
  return ''
}
const keyOf = (prop) => (prop.computed ? '' : nameOf(prop.key))
const isCreateElement = (call) => /(?:^|\.)createElement$/.test(nameOf(call.callee))

// Every string literal and template chunk, with its chain of [node, edge].
function* strings(node, path = []) {
  if (!node || typeof node.type !== 'string') return
  if (node.type === 'Literal' && typeof node.value === 'string') yield { text: node.value, path }
  // a template is judged whole: its chunks joined, the ${…} parts as spaces
  if (node.type === 'TemplateLiteral') yield { text: node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(' '), path }
  for (const [edge, child] of Object.entries(node)) {
    if (edge === 'type' || edge === 'start' || edge === 'end' || edge === 'quasis') continue
    const items = Array.isArray(child) ? child : [child]
    for (const [i, item] of items.entries()) {
      if (item && typeof item.type === 'string') yield* strings(item, [...path, [node, edge, Array.isArray(child) ? i : -1]])
    }
  }
}

// 'text': a person reads it; 'skip': markup, lookups, developer strings;
// 'free': anywhere else. `viaCall` marks a literal passed to a helper call.
function classify(path) {
  const [parent, edge] = path[path.length - 1] ?? []
  if (!parent) return { kind: 'free' }
  if (parent.type === 'ExpressionStatement' && parent.directive) return { kind: 'skip' }
  if (parent.type === 'Property' && edge === 'key' && !parent.computed) return { kind: 'skip' }
  if (parent.type === 'MemberExpression' && edge === 'property') return { kind: 'skip' }
  if (parent.type === 'BinaryExpression' && /^[=!]==?$|^in$/.test(parent.operator)) return { kind: 'skip' }
  if (parent.type === 'SwitchCase' && edge === 'test') return { kind: 'skip' }
  if (/^(?:Import|Export\w+)Declaration$|^ImportExpression$/.test(parent.type)) return { kind: 'skip' }
  let viaCall = false
  for (let i = path.length - 1; i >= 0; i--) {
    const [node, through, index] = path[i]
    if (node.type === 'MemberExpression' && through === 'property') return { kind: 'skip' } // labels[a ? 'x' : 'y']
    if (node.type === 'Property' && through === 'value') {
      const key = keyOf(node)
      if (MARKUP.test(key)) return { kind: 'skip' }
      if (NAMED.test(key)) return { kind: 'text', viaCall }
    }
    if (node.type === 'AssignmentPattern' && through === 'right') {
      const key = nameOf(node.left)
      if (NAMED.test(key)) return { kind: 'text', viaCall }
    }
    if (node.type === 'AssignmentExpression' && through === 'right' && node.left.type === 'MemberExpression') {
      const prop = node.left.computed ? '' : node.left.property.name
      if (TEXT_PROP.test(prop)) return { kind: 'text', viaCall }
      if (prop === 'className' || /\.style$/.test(nameOf(node.left.object))) return { kind: 'skip' }
    }
    if (node.type === 'NewExpression' && /Error$/.test(nameOf(node.callee))) return { kind: 'skip' }
    if (node.type === 'CallExpression' && through === 'arguments') {
      const callee = nameOf(node.callee)
      if (isCreateElement(node)) return index >= 2 ? { kind: 'text', viaCall } : { kind: index === 0 ? 'skip' : 'free' }
      if (/(?:^|\.)setAttribute$/.test(callee)) {
        const attr = node.arguments[0]?.type === 'Literal' ? String(node.arguments[0].value) : ''
        return index === 1 && NAMED.test(attr) ? { kind: 'text', viaCall } : { kind: 'skip' }
      }
      if (NOT_TEXT.test(callee)) return { kind: 'skip' }
      viaCall = true
    }
  }
  return { kind: 'free' }
}

export function scan(source, file = 'input.tsx') {
  const js = transformSync(source, { loader: file.endsWith('x') ? 'tsx' : 'ts', jsx: 'transform', format: 'esm', charset: 'utf8' }).code
  const tree = parse(js, { ecmaVersion: 'latest', sourceType: 'module' })
  const offenders = []
  for (const { text, path } of strings(tree)) {
    if (!/\p{L}/u.test(text)) continue
    const { kind, viaCall } = classify(path)
    if (kind === 'skip') continue
    // in a text position every word counts, except a mode token handed to a
    // helper (splitParts(word, 'char')); elsewhere only prose does
    const hit = kind === 'text' ? !(viaCall && word(text)) : prose(text) && !code(text)
    if (hit && !offenders.includes(text)) offenders.push(text)
  }
  return offenders
}
