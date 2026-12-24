#!/usr/bin/env node
/**
 * Moves the editor's hardcoded text into the message catalogue.
 *
 *   node scripts/i18n/extract.mjs            rewrite src/ in place and update src/i18n/locales/en.json
 *   node scripts/i18n/extract.mjs --check    change nothing; exit 1 if any text is still hardcoded
 *   node scripts/i18n/extract.mjs --report F write what was found (and what was left for a person) to F
 *   node scripts/i18n/extract.mjs --only P   only files whose path contains P
 *
 * A string that looks like text but isn't (a list of ids that happen to be
 * words) is left alone if its line, or the one above, says `// i18n-ignore`.
 * A list written where it is used (`[["add", "Add"], …].map(…)`) may hold
 * words that are shown and values that are tested; it is reported rather
 * than touched, until `// i18n-text` above it says its words are only shown.
 *
 * It reads the source as TypeScript does. Text in JSX, in the properties and
 * arguments that carry text (label, title, hint, a notification's message…)
 * and anything written as a sentence becomes `tr("key", { values })`, with
 * the English moved to the catalogue under a key made from its file and its
 * first words. Text interleaved with values becomes one message with
 * placeholders; a hand-made plural (`${n} layer${n === 1 ? "" : "s"}`)
 * becomes a plural message whose variants are whole phrases. Text a module
 * builds as it loads is made to be read when shown instead (a getter, or
 * `perLocale`), so it follows a change of language.
 *
 * Running it again is safe: what is already `tr()` is left alone.
 */
import ts from "typescript";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const CHECK = flag("--check");
const ONLY = option("--only");
const REPORT = option("--report");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = resolve(ROOT, "src");
const I18N = resolve(SRC, "i18n");
const CATALOG = resolve(I18N, "locales/en.json");

/* ------------------------------------------------------------------ what counts as text */

const UNITS = new Set(["mm", "cm", "px", "pt", "in", "deg", "ms", "s", "kb", "mb", "gb", "dpi", "ppi", "x", "y", "w", "h", "ok"]);
/** Capitalised words that are keys, fonts and names of things in code, not text. */
const NOT_WORDS = new Set(
  ("Enter Escape Esc Tab Shift Alt Control Ctrl Meta Mod Cmd Command Option Space Spacebar Backspace Delete Del Home End PageUp PageDown Insert " +
    "ArrowUp ArrowDown ArrowLeft ArrowRight Up Down Left Right Dead Unidentified Process CapsLock Mac Win Windows Linux iPhone iPad " +
    "AbortError NotFoundError QuotaExceededError DataCloneError SecurityError NotAllowedError TypeError RangeError Error " +
    "Arial Helvetica Georgia Verdana Tahoma Inter Courier Times Impact Menlo Monaco Consolas Roboto Lato Montserrat Oswald Poppins Raleway Nunito Merriweather Lora " +
    "SourceGraphic SourceAlpha BackgroundImage BackgroundAlpha FillPaint StrokePaint AltGraph Fn Hyper Super GIF89a GIF87a " +
    "Content-Type Accept Authorization POST GET PUT PATCH DELETE HEAD Infinity NaN Object Array String Number Boolean Date Map Set Promise Symbol")
    .split(" ")
);
const TEXT_SLOT =
  /(label|title|hint|legend|placeholder|tooltip|tip|text|message|msg|description|caption|heading|empty|alt|note|detail|summary|reason|error|status|prompt|subtitle|help|verb|what|shown|warning|info|why|problem|notice|toast|question|keywords|blurb|explain|explanation|headline|body|suffix|prefix)s?$/i;
/** Names that often hold text, but only when what they hold reads as a name. */
const NAME_SLOT = /(^|[a-z])(name|category|group|short|spread|kind|section|tag)s?$/i;
/** Names that are an HTML attribute's, where they are attributes — and anyone's, as the keys of a table of words. */
const ATTRIBUTE_ONLY = /^(wrap|shape|color|background|mode|tool|side|align|position|display|cursor|filter|tone|variant|role|form|method|target|pattern|list|media|part|slot|scope|as|is|sizes|dir|capture|loading|overflow|transform|fill|stroke)$/;
const NEVER_SLOT =
  /^(className|class|style|key|id|type|variant|role|href|src|accept|fontFamily|font|family|value|defaultValue|mime|ext|extension|d|path|url|selector|event|code|locale|lang|testId|htmlFor|form|method|target|rel|viewBox|fill|stroke|transform|xmlns|inputMode|autoComplete|list|pattern|icon|tone|side|align|mode|tool|as|is|slot|part|charset|crossOrigin|loading|decoding|dir|wrap|enterKeyHint|capture|sandbox|shape|scope|headers|media|sizes|srcSet|color|background|cursor|display|position|overflow|filter|mixBlendMode|shortcut|accelerator|combo|keys|fileName|filename|tagName|nodeName|displayName|eventName)$/;
const TEXT_ARIA = new Set(["aria-label", "aria-description", "aria-valuetext", "aria-roledescription", "aria-placeholder"]);
const INLINE_TAGS = new Set(["strong", "b", "em", "i", "kbd", "code", "span", "a", "u", "sup", "sub", "small", "mark", "abbr", "cite", "q", "samp", "var"]);
const SKIP_CALLEES = new Set(
  ("has get set add delete includes startsWith endsWith indexOf lastIndexOf split join replace replaceAll match matchAll test exec search padStart padEnd localeCompare " +
    "getContext createElement createElementNS querySelector querySelectorAll getElementById getElementsByClassName closest matches addEventListener removeEventListener dispatchEvent " +
    "setAttribute getAttribute removeAttribute hasAttribute toggleAttribute setProperty getPropertyValue removeProperty getItem setItem removeItem append postMessage toBlob toDataURL " +
    "convertToBlob getData setData execCommand createObjectStore objectStore transaction RegExp URL Worker Blob File DOMException CustomEvent Event KeyboardEvent MouseEvent PointerEvent " +
    "log warn debug assert mark measure fetch importScripts require btoa atob matchMedia supports fillText strokeText measureText load check define toLocaleString toLocaleDateString " +
    "toLocaleTimeString DateTimeFormat NumberFormat Collator PluralRules ListFormat encode decode normalize at charAt concat slice substring trim tr trRich perLocale createTextNode " +
    "insertAdjacentHTML insertAdjacentText write setRequestHeader getResponseHeader open key from of entries registerShortcut")
    .split(" ")
);
const ENTITIES = { amp: "&", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", lt: "<", gt: ">", quot: '"', apos: "'", hellip: "…", mdash: "—", ndash: "–", times: "×", middot: "·", copy: "©" };

const letters = (s) => /\p{L}{2,}/u.test(s);
const machineToken = (s, inWords = false) => {
  const t = s.trim();
  return (
    UNITS.has(t.toLowerCase()) ||
    /^[a-z][\w-]*$/.test(t) && !(inWords && /^[a-z]{3,}$/.test(t)) || // one lower-case token: a value, not a word (unless it sits where words go)
    /^[a-z][\w.+-]*\/[\w.+*-]+$/.test(t) || // a mime type or path
    /^(#[\w-]+$|\.[\w-]|\/|data:|https?:|blob:|--)/.test(t) ||
    /rgba?\(|gradient\(|var\(--|\d(px|mm) (solid|dashed|dotted)|^-?\d[\d.]*(px)?(\s+-?\d[\d.]*(px)?)+\s/.test(t) || // a shadow, a border, a gradient
    /^[MLHVCSQTAZmlhvcsqtaz]\s*-?[\d.]+[\s,]+-?[\d.]/.test(t) || // SVG path data
    /,\s*(sans-serif|serif|monospace|system-ui)\b/.test(t) || // a font stack
    /^\d+(\.\d+)?(px|em|rem)(\s|$)/.test(t) ||
    /^[\w-]+:\s*[^;]+;/.test(t) || // CSS
    /^(Ctrl|Cmd|Mod|Alt|Shift|Meta|Option)\s*\+/.test(t) || // a key combination (shortcuts are put into words elsewhere)
    (/^[A-Z0-9_]+$/.test(t) && t.length <= 4 && !/^(OK|ON|OFF|NEW|ALL)$/.test(t)) || // RGB, CMYK, DPI…
    /="|\/>|<\/|^<\w/.test(t) || // markup
    (!inWords && !/\p{Lu}/u.test(t.replace(/\{\w+\}/g, "")) && /(^|\s)!?[a-z]+(-[a-z0-9[\]().%/]+)+(\s|$)/.test(t)) // class names
  );
};
const prose = (s) => {
  const t = s.trim();
  const bare = t.replace(/\{\w+\}/g, "");
  return /^[\p{Lu}“"‘'(\d¿¡…{]/u.test(t) && /\s/.test(t) && /\p{Ll}{2,}/u.test(bare) && (/^\p{Lu}/u.test(t) || /\p{L}{3,}/u.test(bare));
};
const capWord = (s) => {
  const t = s.trim();
  return t.length <= 30 && /^\p{Lu}[\p{L}\d'’&/+-]*[…:.?!]?$/u.test(t) && /\p{Ll}/u.test(t);
};
const finished = (s) => /[…:.?!]$/.test(s.trim());

/* ------------------------------------------------------------------ the program */

const config = ts.getParsedCommandLineOfConfigFile(resolve(ROOT, "tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
const program = ts.createProgram({ rootNames: config.fileNames, options: config.options });
const checker = program.getTypeChecker();
const sources = program
  .getSourceFiles()
  .filter((sf) => sf.fileName.startsWith(SRC + "/") && !sf.fileName.startsWith(I18N + "/") && !/\.d\.ts$|\.test\.|\/test\/|testProfile|Worker\.ts$/.test(sf.fileName))
  .filter((sf) => !ONLY || sf.fileName.includes(ONLY));

const report = { manual: [], module: [], derived: [], constant: [], pieces: [], lowercase: [], memo: [], review: [], compare: [], fragments: [], skippedFiles: [] };
const where = (node) => {
  const sf = node.getSourceFile();
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
  return `${relative(ROOT, sf.fileName)}:${line + 1}`;
};
const snippet = (node) => node.getText().replace(/\s+/g, " ").slice(0, 110);

/* ------------------------------------------------------------------ types */

const F = ts.TypeFlags;
const parts = (type) => (type.isUnion() ? type.types : [type]);
const isStringOrNumber = (type, allowMissing = false) =>
  parts(type).every((t) => t.flags & (F.StringLike | F.NumberLike) || (allowMissing && t.flags & (F.Undefined | F.Null))) && parts(type).some((t) => t.flags & (F.StringLike | F.NumberLike));
const isNumber = (type) => parts(type).every((t) => t.flags & F.NumberLike);
const isBoolean = (type) => parts(type).every((t) => t.flags & F.BooleanLike);
const mayBeMissing = (type) => parts(type).some((t) => t.flags & (F.Undefined | F.Null));
/** Whether a place that expects `type` would take any text at all (not just one of a few named values). */
const takesText = (type) =>
  !type ||
  parts(type).some((t) => t.flags & (F.String | F.Any | F.Unknown | F.TypeParameter | F.Object | F.TemplateLiteral | F.Index | F.IndexedAccess | F.Conditional | F.Substitution | F.Intersection));

/* ------------------------------------------------------------------ messages */

const escapeText = (text) => text.replace(/'(?=['{}])/g, "''").replace(/[{}]/g, "'$&'");

class Fail extends Error {}

const hasWords = (node) => {
  let found = false;
  const walk = (n) => {
    if (found) return;
    if ((ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) && letters(n.text)) found = true;
    else if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) found = true;
    else ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
};

const camel = (words) => words.map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1))).join("");
const identifier = (text, fallback) => {
  const words = text
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    // A CONSTANT_NAME reads as its words.
    .map((w) => (/^[A-Z0-9]+$/.test(w) ? w.toLowerCase() : w));
  const name = camel(words).replace(/^\d+/, "");
  return name || fallback;
};

const unwrap = (e) => {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression?.(e)) e = e.expression;
  return e;
};

/** A name for a value in a message, from the expression that makes it. */
const nameFor = (expr, fallback = "value") => {
  const e = unwrap(expr);
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text === "length" ? "count" : e.name.text;
  if (ts.isElementAccessExpression(e)) return nameFor(e.expression, fallback);
  if (ts.isCallExpression(e)) {
    if (ts.isPropertyAccessExpression(e.expression) && /^(to[A-Z]\w*|trim\w*|slice|join|padStart|padEnd|replace\w*|map|filter)$/.test(e.expression.name.text)) return nameFor(e.expression.expression, fallback);
    if (e.arguments.length) return nameFor(e.arguments[0], fallback);
    return nameFor(e.expression, fallback);
  }
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) return identifier(`not ${nameFor(e.operand, "it")}`, fallback);
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if ((op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) && ts.isStringLiteralLike(unwrap(e.right))) return identifier(`is ${unwrap(e.right).text}`, fallback);
    if ((op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) && ts.isStringLiteralLike(unwrap(e.right))) return identifier(`not ${unwrap(e.right).text}`, fallback);
    if (op === ts.SyntaxKind.GreaterThanToken || op === ts.SyntaxKind.GreaterThanEqualsToken) return identifier(`has ${nameFor(e.left, "some")}`, fallback);
    return nameFor(e.left, fallback);
  }
  return fallback;
};

/** One message being put together: its parts, and the values it is given. */
class Message {
  constructor(jsx) {
    this.jsx = jsx;
    this.params = new Map(); // expression source → { name, source, guards }
    this.tags = new Map(); // name → handler source
    /** The conditions the part being built sits under: [condition source, which branch]. */
    this.guards = [];
  }
  param(expr, { fallback = "value", wrap = (s) => s } = {}) {
    const source = wrap(expr.getText());
    const known = this.params.get(source);
    if (known) {
      // Used under other conditions too: it is worked out wherever both are.
      let same = 0;
      while (same < known.guards.length && same < this.guards.length && known.guards[same][0] === this.guards[same][0] && known.guards[same][1] === this.guards[same][1]) same += 1;
      known.guards = known.guards.slice(0, same);
      return known.name;
    }
    let name = identifier(nameFor(expr, fallback), fallback);
    const taken = new Set([...this.params.values()].map((p) => p.name));
    for (let i = 2, base = name; taken.has(name); i += 1) name = `${base}${i}`;
    this.params.set(source, { name, source, guards: [...this.guards] });
    return name;
  }
  /** Build a branch of a condition: a value only that branch uses is only worked out when the branch is taken, as it was. */
  under(condition, taken, make) {
    this.guards.push([condition.getText(), taken]);
    try {
      return make();
    } finally {
      this.guards.pop();
    }
  }
  /** Parts for an expression that makes text; throws `Fail` for one that can't be a message. */
  build(expr) {
    const e = unwrap(expr);
    if (ts.isStringLiteralLike(e)) return [{ t: "text", v: e.text }];
    if (ts.isTemplateExpression(e)) {
      const out = [{ t: "text", v: e.head.text }];
      for (const span of e.templateSpans) out.push(...this.build(span.expression), { t: "text", v: span.literal.text });
      return out;
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken && checker.getTypeAtLocation(e).flags & F.StringLike) {
      return [...this.build(e.left), ...this.build(e.right)];
    }
    if (ts.isConditionalExpression(e) && (hasWords(e.whenTrue) || hasWords(e.whenFalse) || this.isEmpty(e.whenTrue) || this.isEmpty(e.whenFalse))) {
      const whenTrue = this.under(e.condition, true, () => this.branch(e.whenTrue));
      const whenFalse = this.under(e.condition, false, () => this.branch(e.whenFalse));
      return [this.choice(e.condition, whenTrue, whenFalse)];
    }
    // The helper several files define: plural(n, "page") → "3 pages".
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "plural" && e.arguments.length >= 2 && e.arguments.slice(1).every(ts.isStringLiteralLike)) {
      const [count, one, many] = e.arguments;
      const name = this.param(count, { fallback: "count" });
      const phrase = (word) => [{ t: "param", name }, { t: "text", v: ` ${word}` }];
      return [{ t: "choice", kind: "plural", name, options: [["one", phrase(one.text)], ["other", phrase(many ? many.text : `${one.text}s`)]] }];
    }
    if (hasWords(e)) throw new Fail("a value with text inside it");
    const type = checker.getTypeAtLocation(e);
    if (!isStringOrNumber(type, this.jsx)) throw new Fail(`a value that isn't text or a number (${checker.typeToString(type).slice(0, 40)})`);
    return [{ t: "param", name: this.param(e, mayBeMissing(type) ? { wrap: (s) => `${s} ?? ""` } : {}) }];
  }
  isEmpty(e) {
    const u = unwrap(e);
    return (ts.isStringLiteralLike(u) && u.text === "") || (this.jsx && (u.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(u) && u.text === "undefined")));
  }
  branch(e) {
    return this.isEmpty(e) ? [] : this.build(e);
  }
  choice(condition, whenTrue, whenFalse) {
    const c = unwrap(condition);
    if (ts.isBinaryExpression(c)) {
      const op = c.operatorToken.kind;
      const K = ts.SyntaxKind;
      const literal = (n) => (ts.isNumericLiteral(unwrap(n)) ? Number(unwrap(n).text) : null);
      const count = literal(c.right) !== null ? c.left : literal(c.left) !== null && (op === K.EqualsEqualsEqualsToken || op === K.EqualsEqualsToken) ? c.right : null;
      const n = count === c.left ? literal(c.right) : literal(c.left);
      if (count && !hasWords(count) && isNumber(checker.getTypeAtLocation(count))) {
        const name = () => this.param(count, { fallback: "count" });
        const plural = (options) => ({ t: "choice", kind: "plural", name: name(), options });
        if (n === 1 && (op === K.EqualsEqualsEqualsToken || op === K.EqualsEqualsToken)) return plural([["one", whenTrue], ["other", whenFalse]]);
        if (n === 1 && (op === K.ExclamationEqualsEqualsToken || op === K.ExclamationEqualsToken)) return plural([["one", whenFalse], ["other", whenTrue]]);
        if (n === 1 && op === K.GreaterThanToken) return plural([["=0", whenFalse], ["one", whenFalse], ["other", whenTrue]]);
        if (n === 0 && (op === K.EqualsEqualsEqualsToken || op === K.EqualsEqualsToken)) return plural([["=0", whenTrue], ["other", whenFalse]]);
      }
    }
    if (hasWords(c)) {
      // A condition on a named value (kind === "layer") is still a yes or no.
      let wordy = false;
      const walk = (n) => {
        if (ts.isJsxElement(n) || ts.isTemplateExpression(n)) wordy = true;
        ts.forEachChild(n, walk);
      };
      walk(c);
      if (wordy) throw new Fail("a condition with text inside it");
    }
    const yesNo = isBoolean(checker.getTypeAtLocation(c));
    const name = this.param(c, { fallback: "flag", wrap: (s) => (yesNo ? s : `!!(${s})`) });
    return { t: "choice", kind: "select", name, options: [["true", whenTrue], ["other", whenFalse]] };
  }
}

/** Every text there is in a message's parts, variants and all. */
const allText = (list) => list.map((p) => (p.t === "text" ? p.v : p.t === "choice" ? p.options.map(([, o]) => allText(o)).join(" ") : p.t === "tag" ? allText(p.parts ?? []) : "")).join("");
const firstText = (list) => list.map((p) => (p.t === "text" ? p.v : p.t === "choice" ? firstText(p.options[p.options.length - 1][1]) : p.t === "tag" ? firstText(p.parts ?? []) : p.t === "param" ? `{${p.name}}` : "")).join("");

/** The parts with one choice already made (by name), wherever it comes up. */
const decide = (list, name, label) =>
  list.flatMap((p) => {
    if (p.t === "choice" && p.name === name) return decide((p.options.find(([l]) => l === label) ?? p.options[p.options.length - 1])[1], name, label);
    if (p.t === "choice") return [{ ...p, options: p.options.map(([l, o]) => [l, decide(o, name, label)]) }];
    if (p.t === "tag" && p.parts) return [{ ...p, parts: decide(p.parts, name, label) }];
    return [p];
  });

/** A message's parts as ICU text: a choice is lifted out so each variant is the whole phrase. */
const serialise = (list, depth = 0) => {
  const find = (ps) => {
    for (const p of ps) {
      if (p.t === "choice") return p;
      if (p.t === "tag" && p.parts) {
        const inner = find(p.parts);
        if (inner) return inner;
      }
    }
    return null;
  };
  const choice = find(list);
  if (!choice) {
    return list
      .map((p) => (p.t === "text" ? escapeText(p.v) : p.t === "param" ? `{${p.name}}` : p.parts ? `<${p.name}>${serialise(p.parts, depth)}</${p.name}>` : `<${p.name}/>`))
      .join("");
  }
  if (depth >= 3) throw new Fail("more than three choices in one message");
  const options = choice.options.map(([label, own]) => `${label} {${serialise(decide(list, choice.name, label), depth + 1)}}`);
  return `{${choice.name}, ${choice.kind}, ${options.join(" ")}}`;
};

/* ------------------------------------------------------------------ JSX text */

const decodeEntities = (text) =>
  text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, name) => {
    if (name[0] === "#") return String.fromCodePoint(name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10));
    if (!(name in ENTITIES)) throw new Fail(`the entity ${whole}`);
    return ENTITIES[name];
  });

/** JSX text as React sees it: lines trimmed and joined with a space, blank lines gone. */
const jsxText = (raw) => {
  const lines = raw.split(/\r\n|\n|\r/);
  const kept = [];
  lines.forEach((line, i) => {
    let s = line.replace(/\t/g, " ");
    if (i > 0) s = s.replace(/^ +/, "");
    if (i < lines.length - 1) s = s.replace(/ +$/, "");
    if (s) kept.push(s);
  });
  return decodeEntities(kept.join(" "));
};

/* ------------------------------------------------------------------ where a string sits */

const functionName = (fn) => {
  if (!fn) return "";
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  const p = fn.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isPropertyAssignment(p)) return p.name.getText();
  if (p && ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent)) return p.parent.name.getText();
  return "";
};
const enclosingFunction = (node) => {
  for (let a = node.parent; a; a = a.parent) if (ts.isFunctionLike(a)) return a;
  return null;
};
const atModuleLevel = (node) => {
  for (let a = node.parent; a; a = a.parent) {
    if (ts.isFunctionLike(a)) return false;
    if (ts.isPropertyDeclaration(a) && !a.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) return false;
  }
  return true;
};
const COMPARISONS = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InKeyword, ts.SyntaxKind.InstanceOfKeyword, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken]);

/** The place an expression's value ends up: a property, an attribute, an argument… */
const slotOf = (root) => {
  let node = root;
  let inArray = false;
  for (;;) {
    const p = node.parent;
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) || ts.isSatisfiesExpression?.(p)) node = p;
    else if (ts.isConditionalExpression(p) && p.condition !== node) node = p;
    else if (ts.isBinaryExpression(p) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind)) node = p;
    else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && p.right === node) node = p;
    else if (ts.isArrayLiteralExpression(p)) {
      inArray = true;
      node = p;
    } else if (ts.isJsxExpression(p)) {
      if (ts.isJsxAttribute(p.parent)) return { kind: "attr", name: p.parent.name.getText(), node: p.parent, inArray };
      return { kind: "child", name: "", inArray };
    } else if (ts.isJsxAttribute(p)) return { kind: "attr", name: p.name.getText(), node: p, inArray };
    else if (ts.isArrowFunction(p) && p.body === node) return { kind: "return", name: functionName(p), inArray };
    else if (ts.isReturnStatement(p)) return { kind: "return", name: functionName(enclosingFunction(p)), inArray };
    else if (ts.isPropertyAssignment(p) && p.initializer === node) return { kind: "prop", name: p.name.getText().replace(/^["']|["']$/g, ""), node: p, inArray };
    else if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.arguments?.includes(node)) {
      const callee = p.expression.getText();
      const last = ts.isPropertyAccessExpression(p.expression) ? p.expression.name.text : callee;
      let name = "";
      try {
        const signature = checker.getResolvedSignature(p);
        const index = p.arguments.indexOf(node);
        const parameter = signature?.parameters[Math.min(index, (signature?.parameters.length ?? 1) - 1)];
        name = parameter?.name ?? "";
      } catch {
        name = "";
      }
      return { kind: "arg", name, callee, last, inArray };
    } else if (ts.isVariableDeclaration(p) && p.initializer === node) return { kind: "var", name: p.name.getText(), node: p, inArray };
    else if ((ts.isParameter(p) || ts.isBindingElement(p)) && p.initializer === node) return { kind: "default", name: (p.propertyName ?? p.name).getText(), inArray };
    else if (ts.isPropertyDeclaration(p) && p.initializer === node) return { kind: "var", name: p.name.getText(), inArray };
    else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === node) return { kind: "assign", name: p.left.getText().split(".").pop() ?? "", inArray };
    else if (ts.isBinaryExpression(p) && COMPARISONS.has(p.operatorToken.kind)) return { kind: "compare", name: "", inArray };
    else if (inArray && (ts.isPropertyAccessExpression(p) || ts.isForOfStatement(p))) return { kind: "inline", name: "", inArray, node };
    else if (ts.isCaseClause(p) || ts.isElementAccessExpression(p) || ts.isPropertyAccessExpression(p) || ts.isTypeOfExpression(p) || ts.isTaggedTemplateExpression(p) || ts.isComputedPropertyName(p) || ts.isExpressionStatement(p) || ts.isEnumMember(p) || ts.isExternalModuleReference?.(p)) return { kind: "code", name: "", inArray };
    else if (ts.isTemplateSpan(p)) return { kind: "span", name: "", inArray };
    else return { kind: "other", name: "", inArray };
  }
};

/** Whether a node's line, or the one above, carries a marker comment. */
const marked = (node, marker) => {
  const sf = node.getSourceFile();
  const lines = sf.getFullText().split("\n");
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
  return lines[line].includes(marker) || (lines[line - 1] ?? "").includes(marker);
};
/** `// i18n-ignore` on a line (or the one above) says its strings are not text, whatever they look like. */
const ignored = (node) => marked(node, "i18n-ignore");

/** Whether text in this place is for a person to read. "review": it looked like it, on thinner evidence. */
const verdict = (root, text) => {
  if (!letters(text)) return false;
  if (ignored(root)) return false;
  // `// i18n-text` at the end of a line (or on the one above) says its strings are words, whatever they look like.
  if (marked(root, "i18n-text") && slotOf(root).kind !== "inline") return !["compare", "code"].includes(slotOf(root).kind);
  const slot = slotOf(root);
  if (slot.kind === "compare") {
    if (prose(text) || capWord(text)) report.compare.push(`${where(root)}  ${snippet(root.parent)}`);
    return false;
  }
  if (slot.kind === "code") return false;
  if (slot.kind === "inline") {
    // A list written where it is used (`["Top", "Bottom"].map(...)`): its words may be shown, and may be values the code tests. Listed, for a person to say.
    const wordsToShow = (prose(text) || capWord(text) || /\s/.test(text.trim())) && !NOT_WORDS.has(text.trim()) && !machineToken(text, true);
    // `// i18n-text` above the list says its words are only ever shown.
    const lines = root.getSourceFile().getFullText().split("\n");
    const from = root.getSourceFile().getLineAndCharacterOfPosition(slot.node.getStart()).line - 1;
    const to = root.getSourceFile().getLineAndCharacterOfPosition(root.getStart()).line;
    if (lines.slice(Math.max(0, from), to + 1).some((l) => l.includes("i18n-text"))) return wordsToShow;
    if (wordsToShow && (prose(text) || capWord(text))) report.constant.push(`${where(root)}  ${snippet(slot.node).slice(0, 130)}`);
    return false;
  }
  let contextual;
  try {
    contextual = checker.getContextualType(root);
  } catch {
    contextual = undefined;
  }
  if (!takesText(contextual)) {
    // Inside `as const`, a word is its own type: it may be a name to show as well as a value to test. Listed, for a person to say.
    if ((prose(text) || capWord(text)) && !NOT_WORDS.has(text.trim()) && !machineToken(text)) {
      for (let a = root.parent; a && !ts.isStatement(a); a = a.parent) {
        if (ts.isAsExpression(a) && a.type.getText() === "const") {
          report.constant.push(`${where(root)}  ${snippet(a).slice(0, 120)}`);
          break;
        }
      }
    }
    return false;
  }
  const name = slot.name;
  // A place that is for words: a text attribute or property, or what an element shows.
  const forWords =
    slot.kind === "child" ||
    (slot.kind === "attr" && (TEXT_SLOT.test(name) || TEXT_ARIA.has(name) || /^(title|alt|placeholder|label)$/.test(name))) ||
    (slot.kind !== "attr" && slot.kind !== "arg" && /^(label|title|hint|subtitle|placeholder|description|keywords|tooltip|tip|caption|heading|legend|detail|summary)$/.test(name));
  if (machineToken(text, forWords)) return false;
  if (slot.kind === "attr") {
    const element = slot.node.parent.parent;
    const intrinsic = /^[a-z]/.test(element.tagName.getText());
    if (name.startsWith("data-") && name !== "data-tip") return false;
    if (name.startsWith("aria-")) return TEXT_ARIA.has(name);
    if (NEVER_SLOT.test(name) || (intrinsic && /^(name|value|content|label)$/.test(name) && name !== "label")) return false;
    if (TEXT_SLOT.test(name) || /^(title|alt|placeholder|label)$/.test(name)) return true;
    if (!intrinsic && (prose(text) || (capWord(text) && !NOT_WORDS.has(text.trim())))) return NAME_SLOT.test(name) || prose(text) ? true : "review";
    return false;
  }
  if (slot.kind === "child") return true;
  if (NEVER_SLOT.test(name) && !(slot.kind === "prop" && ATTRIBUTE_ONLY.test(name) && (prose(text) || capWord(text)))) return false;
  if (slot.kind === "arg") {
    if (SKIP_CALLEES.has(slot.last) || /^console\./.test(slot.callee)) return false;
    if (/Error$/.test(slot.last) && !/^[\p{Lu}“"‘]/u.test(text.trim())) return false;
  }
  const upper = /^[\p{Lu}“"‘'(\d…]/u.test(text.trim());
  if (TEXT_SLOT.test(name)) {
    if (slot.kind === "prop" || /keywords/i.test(name)) return true;
    return upper || prose(text);
  }
  if (prose(text)) return true;
  if (capWord(text) && !NOT_WORDS.has(text.trim().replace(/[…:.?!]$/, ""))) {
    if (finished(text)) return true;
    if (NAME_SLOT.test(name)) return true;
    return "review";
  }
  return false;
};

/* ------------------------------------------------------------------ finding it */

const namespaceOf = (file) => {
  const rel = relative(SRC, file).replace(/\.tsx?$/, "");
  const segments = rel.split("/").filter((s, i) => !(i === 0 && (s === "components" || s === "lib")));
  return segments.map((s) => identifier(s, "x")).map((s) => s.charAt(0).toLowerCase() + s.slice(1)).join(".");
};

const sites = []; // { sf, start, end, message, render(key), node }
const structural = new Map(); // sf → [{ start, end, text }]
const needs = new Map(); // sf → Set of names to import
const need = (sf, name) => (needs.get(sf) ?? needs.set(sf, new Set()).get(sf)).add(name);
const edit = (sf, start, end, text) => (structural.get(sf) ?? structural.set(sf, []).get(sf)).push({ start, end, text });

const paramsSource = (message) => {
  const list = [...message.params.values()];
  if (!list.length) return "";
  const guarded = (p) => p.guards.reduceRight((inner, [condition, taken]) => (taken ? `${condition} ? ${inner} : ""` : `${condition} ? "" : ${inner}`), p.guards.length && /\?\?|\|\||&&/.test(p.source) ? `(${p.source})` : p.source);
  return `, { ${list.map((p) => (p.source === p.name && !p.guards.length ? p.name : `${p.name}: ${guarded(p)}`)).join(", ")} }`;
};

/** Record a message found at [start, end) of a file, to be written there as `wrap(tr(...))`. */
const found = (node, start, end, message, list, wrap = (s) => s) => {
  const text = serialise(list);
  const sf = node.getSourceFile();
  const tags = [...message.tags.entries()];
  need(sf, tags.length ? "trRich" : "tr");
  sites.push({
    sf,
    node,
    start,
    end,
    text,
    render: (key) =>
      wrap(tags.length ? `trRich("${key}"${paramsSource(message) || ", undefined"}, { ${tags.map(([name, source]) => `${name}: ${source}`).join(", ")} })` : `tr("${key}"${paramsSource(message)})`),
  });
  lazily(node);
};

/** A message in an expression (a literal, a template, a + of them): found, or left with a note of why. */
const tryExpression = (node) => {
  const message = new Message(false);
  let list = null;
  let failure = null;
  try {
    list = message.build(node);
    serialise(list);
  } catch (error) {
    if (!(error instanceof Fail)) throw error;
    failure = error;
  }
  // Judged by how it reads once put together (a choice by its last variant), or by its own words if it can't be.
  const preview = list ? firstText(list) : ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((s) => `{x}${s.literal.text}`).join("") : ts.isStringLiteralLike(node) ? node.text : node.getText();
  const words = list ? allText(list) : preview;
  if (!letters(words)) return false;
  const judged = verdict(node, preview);
  if (!judged) return false;
  if (failure) {
    report.manual.push(`${where(node)}  [${failure.message}]  ${snippet(node)}`);
    return true;
  }
  if (list.length === 1 && list[0].t !== "text") return false;
  if (judged === "review") report.review.push(`${where(node)}  ${slotOf(node).kind}:${slotOf(node).name || slotOf(node).callee || ""}  ${snippet(node)}`);
  found(node, node.getStart(), node.getEnd(), message, list, ts.isJsxAttribute(node.parent) ? (s) => `{${s}}` : (s) => s);
  return true;
};

/** The children of a JSX element: runs of text and values become one message each. */
const jsxChildren = (parent) => {
  // What is in <code> or <pre> is to be typed as it stands.
  if (ts.isJsxElement(parent) && /^(code|pre|kbd|samp)$/.test(parent.openingElement.tagName.getText())) {
    return;
  }
  const items = parent.children.map((child) => {
    if (ts.isJsxText(child)) return { child, text: true };
    if (ts.isJsxExpression(child) && child.expression) return { child, expression: true };
    if (ts.isJsxElement(child) && INLINE_TAGS.has(child.openingElement.tagName.getText()) && !child.openingElement.attributes.properties.some((a) => ts.isJsxAttribute(a) && /^(title|aria-label|alt)$/.test(a.name.getText()))) return { child, inline: true };
    if (ts.isJsxSelfClosingElement(child) && child.tagName.getText() === "br") return { child, br: true };
    return { child };
  });
  let messages = 0;
  let barriers = 0;
  for (let i = 0; i < items.length; ) {
    // One run: as many neighbours as can be parts of the same message.
    const message = new Message(true);
    const run = [];
    let j = i;
    const partsOf = (item) => {
      if (item.text) return [{ t: "text", v: jsxText(item.child.text) }];
      if (item.expression) return message.build(item.child.expression);
      if (item.br) {
        const name = tagName(message, "br", `() => ${item.child.getText()}`);
        return [{ t: "tag", name, parts: null }];
      }
      if (item.inline) {
        const inner = [];
        for (const c of item.child.children) {
          if (ts.isJsxText(c)) inner.push({ t: "text", v: jsxText(c.text) });
          else if (ts.isJsxExpression(c) && c.expression) inner.push(...message.build(c.expression));
          else if (ts.isJsxExpression(c)) continue;
          else throw new Fail("markup inside markup");
        }
        if (inner.some((p) => p.t === "choice")) throw new Fail("a choice inside markup");
        const open = item.child.openingElement.getText();
        const name = tagName(message, item.child.openingElement.tagName.getText(), `(c) => ${open}{c}${item.child.closingElement.getText()}`);
        return [{ t: "tag", name, parts: inner }];
      }
      throw new Fail("not part of a sentence");
    };
    for (; j < items.length; j += 1) {
      const snapshot = { params: new Map(message.params), tags: new Map(message.tags) };
      try {
        run.push({ item: items[j], parts: partsOf(items[j]) });
      } catch (error) {
        if (!(error instanceof Fail)) throw error;
        message.params = snapshot.params;
        message.tags = snapshot.tags;
        break;
      }
    }
    // Blank text at either end of a run is layout, not part of the message.
    const blank = (r) => r.item.text && !r.parts[0].v.trim();
    while (run.length && blank(run[0])) run.shift();
    while (run.length && blank(run[run.length - 1])) run.pop();
    const list = run.flatMap((r) => r.parts);
    const direct = list.filter((p) => p.t === "text").map((p) => p.v).join("");
    const worth =
      run.length > 0 &&
      letters(allText(list)) &&
      !machineToken(allText(list), true) &&
      (run.some((r) => r.item.text && letters(r.parts[0].v)) || (run.length > 1 && list.some((p) => p.t === "choice") && !list.some((p) => p.t === "tag"))) &&
      !(list.length === 1 && list[0].t !== "text");
    if (worth && (letters(direct) || list.some((p) => p.t === "choice"))) {
      // Trim the message; the space trimmed stays in the source, where JSX treats it as it always did.
      const first = run[0];
      const last = run[run.length - 1];
      let start = first.item.child.getFullStart();
      let end = last.item.child.getEnd();
      if (first.item.text) {
        const lead = first.item.child.text.match(/^\s*/)[0].length;
        start = first.item.child.getFullStart() + lead;
        first.parts[0].v = first.parts[0].v.replace(/^\s+/, "");
      } else start = first.item.child.getStart();
      if (last.item.text) {
        const tail = last.item.child.text.match(/\s*$/)[0].length;
        end = last.item.child.getEnd() - tail;
        last.parts[0].v = last.parts[0].v.replace(/\s+$/, "");
      }
      try {
        // Markup only earns its place in a message that has words around it.
        const used = new Set(list.filter((p) => p.t === "tag").map((p) => p.name));
        for (const name of [...message.tags.keys()]) if (!used.has(name)) message.tags.delete(name);
        // Only the values the message still mentions.
        const mentioned = new Set();
        const note = (ps) => ps.forEach((p) => (p.t === "param" ? mentioned.add(p.name) : p.t === "choice" ? (mentioned.add(p.name), p.options.forEach(([, o]) => note(o))) : p.parts && note(p.parts)));
        note(list);
        for (const [source, p] of [...message.params]) if (!mentioned.has(p.name)) message.params.delete(source);
        found(first.item.child, start, end, message, list, (s) => `{${s}}`);
        messages += 1;
      } catch (error) {
        if (!(error instanceof Fail)) throw error;
        report.manual.push(`${where(first.item.child)}  [${error.message}]  ${parent.getText().replace(/\s+/g, " ").slice(0, 110)}`);
      }
      i = Math.max(j, i + 1);
      if (j < items.length) {
        barriers += 1;
        visit(items[j].child);
        i = j + 1;
      }
      continue;
    }
    // No message here: each child is looked at on its own.
    const upto = Math.max(j, i);
    for (let k = i; k <= Math.min(upto, items.length - 1); k += 1) {
      const { child } = items[k];
      if (ts.isJsxText(child)) continue;
      if (!ts.isJsxText(child) && !(ts.isJsxExpression(child) && !child.expression)) barriers += k === upto || !items[k].expression ? 1 : 0;
      visit(ts.isJsxExpression(child) ? child.expression ?? child : child);
    }
    i = upto + 1;
  }
  if (messages > 1 && barriers > 0 && parent.children.filter((c) => ts.isJsxText(c) && letters(c.text)).length > 1) {
    report.fragments.push(`${where(parent)}  ${parent.getText().replace(/\s+/g, " ").slice(0, 150)}`);
  }
};
const tagName = (message, wanted, source) => {
  let name = wanted.toLowerCase().replace(/[^a-z]/g, "") || "x";
  for (let i = 2, base = name; message.tags.has(name); i += 1) name = `${base}${i}`;
  message.tags.set(name, source);
  return name;
};

const isTrCall = (node) => ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^(tr|trRich)$/.test(node.expression.text);

function visit(node) {
  if (!node) return;
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) || isTrCall(node)) return;
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
    if (ts.isJsxElement(node)) visit(node.openingElement);
    jsxChildren(node);
    return;
  }
  if (ts.isJsxAttribute(node)) {
    if (!node.initializer) return;
    if (ts.isStringLiteral(node.initializer)) tryExpression(node.initializer);
    else visit(node.initializer);
    return;
  }
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
    if (tryExpression(node)) return;
    if (ts.isTemplateExpression(node)) node.templateSpans.forEach((s) => visit(s.expression));
    return;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken && !(ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
    // A + chain that joins text: one message, if any of it is.
    const operands = [];
    const flatten = (n) => (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken ? (flatten(n.left), flatten(n.right)) : operands.push(unwrap(n)));
    flatten(node);
    const wordy = operands.filter((o) => (ts.isStringLiteralLike(o) || ts.isTemplateExpression(o)) && letters(ts.isTemplateExpression(o) ? o.getText() : o.text));
    if (wordy.length && checker.getTypeAtLocation(node).flags & F.StringLike) {
      if (tryExpression(node)) return;
    }
  }
  ts.forEachChild(node, visit);
}

/* ------------------------------------------------------------------ text a module makes as it loads */

const lazyDone = new Set();
/** A message found at a module's top level is read when shown: a getter on its property, else `perLocale` round its table. */
function lazily(node) {
  if (!atModuleLevel(node)) {
    // Kept in useMemo, it wants the language among the dependencies.
    for (let a = node.parent; a; a = a.parent) {
      // (Not useCallback: what a callback says, it says when it is called.)
      if (ts.isCallExpression(a) && ts.isIdentifier(a.expression) && a.expression.text === "useMemo") {
        const line = `${where(a)}  useMemo`;
        if (!report.memo.includes(line)) report.memo.push(line);
        break;
      }
      if (ts.isFunctionLike(a) && !(ts.isCallExpression(a.parent) && a.parent.expression.getText() === "useMemo")) break;
    }
    return;
  }
  const sf = node.getSourceFile();
  let top = node;
  while (top.parent && !ts.isSourceFile(top.parent)) top = top.parent;
  const declaration = ts.isVariableStatement(top) ? top.declarationList.declarations.find((d) => d.initializer && d.initializer.pos <= node.pos && node.end <= d.initializer.end) : null;
  // The value is a property's own (give or take a ?: or brackets): a getter does it.
  let value = node;
  while (ts.isParenthesizedExpression(value.parent) || ts.isConditionalExpression(value.parent) || ts.isAsExpression(value.parent)) value = value.parent;
  const property = ts.isPropertyAssignment(value.parent) && value.parent.initializer === value ? value.parent : null;
  const wrapped = declaration && ts.isCallExpression(declaration.initializer) && declaration.initializer.expression.getText() === "perLocale";
  if (wrapped) return;
  if (property && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) && !(declaration && lazyDone.has(declaration))) {
    if (lazyDone.has(property)) return;
    lazyDone.add(property);
    edit(sf, property.getStart(), property.initializer.getStart(), `get ${property.name.getText()}() { return `);
    edit(sf, property.initializer.getEnd(), property.initializer.getEnd(), `; }`);
    return;
  }
  const type = declaration && checker.getTypeAtLocation(declaration.initializer);
  if (declaration && type && parts(type).every((t) => t.flags & F.Object)) {
    if (lazyDone.has(declaration)) return;
    lazyDone.add(declaration);
    need(sf, "perLocale");
    edit(sf, declaration.initializer.getStart(), declaration.initializer.getStart(), "perLocale(() => (");
    edit(sf, declaration.initializer.getEnd(), declaration.initializer.getEnd(), "))");
    return;
  }
  report.module.push(`${where(node)}  ${snippet(top)}`);
}

for (const sf of sources) {
  const text = sf.getFullText();
  if (/\b(const|let|var|function)\s+(tr|trRich|perLocale)\b/.test(text)) {
    report.skippedFiles.push(relative(ROOT, sf.fileName));
    continue;
  }
  visit(sf);
}

// A table that has both getters and perLocale wants only the one: perLocale covers its getters.
for (const [sf, edits] of structural) {
  const wraps = edits.filter((e) => e.text === "perLocale(() => (").map((e) => e.start);
  if (!wraps.length) continue;
  const ends = edits.filter((e) => e.text === "))").map((e) => e.start);
  const inside = (pos) => wraps.some((start, i) => pos >= start && pos <= ends[i]);
  structural.set(sf, edits.filter((e) => !((e.text.startsWith("get ") || e.text === "; }") && inside(e.start))));
}

/* ------------------------------------------------------------------ tables made from tables */

/**
 * A constant worked out, as its module loads, from a table of messages
 * (`const OPTIONS = MODES.map((m) => ({ label: m.label }))`) holds the
 * words of the language at that moment. Those are listed, for `perLocale`
 * to be put round them by hand where they do hold words.
 */
{
  const inSrc = program.getSourceFiles().filter((sf) => sf.fileName.startsWith(SRC + "/") && !sf.fileName.startsWith(I18N + "/") && !/\.d\.ts$|\.test\.|\/test\//.test(sf.fileName));
  /** A module's top-level values and functions: [declaration, what it is made by, whether it is a function]. */
  const declarations = inSrc.flatMap((sf) =>
    sf.statements.flatMap((st) => {
      if (ts.isFunctionDeclaration(st) && st.body) return [{ d: st, body: st.body, fn: true }];
      if (!ts.isVariableStatement(st)) return [];
      return [...st.declarationList.declarations].filter((d) => d.initializer).map((d) => ({ d, body: d.initializer, fn: ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer) }));
    })
  );
  const byNode = new Map(declarations.map((x) => [x.d, x]));
  const isCalledNow = (n) => {
    const p = n.parent;
    return (ts.isCallExpression(p) && (p.arguments.includes(n) || p.expression === n)) || (ts.isParenthesizedExpression(p) && ts.isCallExpression(p.parent) && p.parent.expression === p);
  };
  /** What a value reads as its module loads (not what is inside a function it only defines); a function: everything in it. */
  const walkLoaded = (x, each) => {
    const walk = (n) => {
      if (n !== x.body && !x.fn && ts.isFunctionLike(n) && !isCalledNow(n) && !ts.isGetAccessor(n)) return;
      each(n);
      ts.forEachChild(n, walk);
    };
    walk(x.body);
  };
  const isLazy = (x) => !x.fn && /^perLocale\(/.test(x.body.getText());
  const tainted = new Map();
  for (const x of declarations) {
    let own = false;
    walkLoaded(x, (n) => {
      if (isTrCall(n) || sites.some((s) => s.node === n)) own = true;
    });
    // A value whose messages are all behind getters is read when shown: nothing is kept.
    if (own || isLazy(x)) tainted.set(x.d, "its own");
  }
  const derivedFrom = new Map();
  for (let grew = true; grew; ) {
    grew = false;
    for (const x of declarations) {
      if (derivedFrom.has(x.d) || isLazy(x)) continue;
      walkLoaded(x, (n) => {
        if (derivedFrom.has(x.d) || !ts.isIdentifier(n) || (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) || (ts.isPropertyAssignment(n.parent) && n.parent.name === n)) return;
        // (Inside a getter it is read when shown.)
        for (let a = n.parent; a && a !== x.body; a = a.parent) if (ts.isGetAccessor(a)) return;
        let symbol = checker.getSymbolAtLocation(n);
        if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
        const from = symbol?.valueDeclaration;
        if (from && from !== x.d && tainted.has(from)) {
          derivedFrom.set(x.d, from.name?.getText() ?? "?");
          if (!tainted.has(x.d)) tainted.set(x.d, "derived");
          grew = true;
        }
      });
    }
  }
  for (const [d, from] of derivedFrom) {
    const x = byNode.get(d);
    if (x.fn) continue;
    const type = checker.getTypeAtLocation(x.body);
    report.derived.push(`${where(d)}  ${d.name.getText()} ← ${from}  [${checker.typeToString(type).slice(0, 50)}]  ${snippet(x.body).slice(0, 100)}`);
  }
  // A value that makes its own messages as the module loads, other than through a getter or perLocale: the same trouble.
  for (const x of declarations) {
    if (x.fn || isLazy(x)) continue;
    let direct = null;
    const walk = (n) => {
      if (direct || (ts.isFunctionLike(n) && !isCalledNow(n))) return;
      if (isTrCall(n)) direct = n;
      else ts.forEachChild(n, walk);
    };
    walk(x.body);
    if (direct) report.derived.push(`${where(direct)}  ${x.d.name.getText()} makes a message as its module loads  ${snippet(direct)}`);
  }
}

/* ------------------------------------------------------------------ words handed to a message */

/**
 * A message given a word the code chose (`tr("…", { what: mask ? "mask" : "layer" })`)
 * is a sentence in pieces: the word stays English, and another language may
 * need the sentence to change with it. Listed, to be made a `select` (or two
 * messages) by hand.
 */
{
  const wordsIn = (node) => {
    let found = null;
    const walk = (n) => {
      if (found || isTrCall(n)) return;
      if (ts.isStringLiteralLike(n) && /\p{L}{3,}/u.test(n.text) && /^[a-z][A-Za-z0-9]*$/.test(n.text) && !ts.isCaseClause(n.parent) && !(ts.isBinaryExpression(n.parent) && COMPARISONS.has(n.parent.operatorToken.kind))) {
        // one lower-case word: likely a word for the sentence ("mask"), unless it is being compared with
        found = n;
      } else if (ts.isStringLiteralLike(n) && /\p{L}{3,}/u.test(n.text) && /\s/.test(n.text.trim()) && !(ts.isBinaryExpression(n.parent) && COMPARISONS.has(n.parent.operatorToken.kind))) found = n;
      else ts.forEachChild(n, walk);
    };
    walk(node);
    return found;
  };
  const look = (n) => {
    if (isTrCall(n) && n.arguments[1] && ts.isObjectLiteralExpression(n.arguments[1])) {
      for (const p of n.arguments[1].properties) {
        const value = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : null;
        if (!value) continue;
        let word = wordsIn(value);
        if (!word && ts.isIdentifier(unwrap(value))) {
          const symbol = ts.isShorthandPropertyAssignment(p) ? checker.getShorthandAssignmentValueSymbol(p) : checker.getSymbolAtLocation(unwrap(value));
          const d = symbol?.valueDeclaration;
          if (d && ts.isVariableDeclaration(d) && d.initializer) word = wordsIn(d.initializer);
        }
        const name = (p.name ?? p).getText();
        const message = JSON.parse(readFileSync(CATALOG, "utf8"))[n.arguments[0].getText().slice(1, -1)] ?? "";
        if (new RegExp(`\\{\\s*${name}\\s*,\\s*(select|plural)`).test(message)) continue;
        if (word) report.pieces.push(`${where(n)}  ${n.arguments[0].getText()}  ← “${word.text}”  ${snippet(value).slice(0, 80)}`);
      }
    }
    ts.forEachChild(n, look);
  };
  sources.forEach(look);
}

/* ------------------------------------------------------------------ words without a capital */

/**
 * Text that starts in lower case and sits where the rules above don't look
 * ("edited yesterday" returned from a function) reads, to them, like a value.
 * What is made only of English words is listed, for a person to say.
 */
{
  let words = null;
  try {
    words = new Set(readFileSync(resolve(ROOT, "node_modules/dictionary-en/index.dic"), "utf8").split("\n").map((l) => l.split("/")[0].toLowerCase()));
  } catch {
    words = null;
  }
  const english = (text) => {
    const tokens = text.replace(/\{\w+\}|\$\{[^}]*\}/g, " ").split(/\s+/).filter(Boolean);
    const bare = tokens.map((t) => t.replace(/^[(“"']+|[)”"'.,:;!?…]+$/g, ""));
    return words && tokens.length >= 2 && bare.every((t) => t === "" || /^\d+$/.test(t) || (/^[a-z’']+$/i.test(t) && words.has(t.toLowerCase()))) && bare.filter((t) => /[a-z]{2,}/i.test(t)).length >= 2;
  };
  const CLASSY = /^(flex|grid|block|inline|hidden|relative|absolute|fixed|sticky|truncate|italic|underline|uppercase|lowercase|capitalize|border|rounded|shadow|transition|group|peer|static|visible|invisible|contents|table|container)$/;
  const look = (n) => {
    if (ts.isImportDeclaration(n) || ts.isTypeNode(n) || isTrCall(n) || ts.isJsxAttribute(n) && /^(className|class|style|d|viewBox|transform)$/.test(n.name.getText())) return;
    if ((ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) && !ignored(n)) {
      const text = ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((sp) => `{x}${sp.literal.text}`).join("") : n.text;
      const slot = slotOf(n);
      if (/^[a-z{]/.test(text.trim()) && english(text) && !text.trim().split(/\s+/).some((t) => CLASSY.test(t)) && !["compare", "code"].includes(slot.kind) && !(slot.kind === "arg" && (SKIP_CALLEES.has(slot.last) || /^console\./.test(slot.callee))) && !/class/i.test(slot.name)) {
        report.lowercase.push(`${where(n)}  ${slot.kind}:${slot.name || slot.callee || ""}  ${snippet(n)}`);
      }
      if (ts.isTemplateExpression(n)) n.templateSpans.forEach((sp) => look(sp.expression));
      return;
    }
    ts.forEachChild(n, look);
  };
  sources.forEach(look);
}

/* ------------------------------------------------------------------ keys */

const catalog = JSON.parse(readFileSync(CATALOG, "utf8"));
const keyOfText = new Map(); // "namespace\0text" → key
for (const [key, text] of Object.entries(catalog)) keyOfText.set(`${key.slice(0, key.lastIndexOf("."))}\0${text}`, key);

const slug = (text) => {
  const plain = text
    .replace(/\{\s*\w+\s*,\s*(plural|select)\s*,/g, " ")
    .replace(/(^|\s)(=\d+|one|other|true|few|many|zero|two)\s*\{/g, " ")
    .normalize("NFD")
    .replace(/[̀-ͯ'’]/g, "")
    .replace(/<\/?\w+\/?>/g, " ")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim();
  const words = [];
  for (const w of plain.split(" ").filter(Boolean)) {
    if (words.length >= 6 || words.join("").length + w.length > 44) break;
    if (!words.includes(w) || words.length < 2) words.push(w.length > 18 ? w.slice(0, 18) : w);
  }
  return camel(words.map((w) => w.toLowerCase())).replace(/^\d+/, (d) => `n${d}`) || "text";
};

// Short text that turns up all over (Cancel, Done, Opacity) is one message, in "common".
const filesOfText = new Map();
for (const site of sites) (filesOfText.get(site.text) ?? filesOfText.set(site.text, new Set()).get(site.text)).add(site.sf.fileName);
const isCommon = (text) => filesOfText.get(text).size >= 3 && text.length <= 28 && !/[{}<]/.test(text);

const taken = new Set(Object.keys(catalog));
const keyFor = (site) => {
  const namespace = isCommon(site.text) ? "common" : namespaceOf(site.sf.fileName);
  const id = `${namespace}\0${site.text}`;
  let key = keyOfText.get(id);
  if (!key) {
    const base = `${namespace}.${slug(site.text)}`;
    key = base;
    for (let i = 2; taken.has(key); i += 1) key = `${base}${i}`;
    taken.add(key);
    keyOfText.set(id, key);
    catalog[key] = site.text;
  }
  return key;
};

/* ------------------------------------------------------------------ writing */

const files = new Map();
for (const site of sites) (files.get(site.sf) ?? files.set(site.sf, []).get(site.sf)).push({ start: site.start, end: site.end, text: site.render(keyFor(site)) });
for (const [sf, edits] of structural) (files.get(sf) ?? files.set(sf, []).get(sf)).push(...edits);

const importLine = (sf, names) => {
  let path = relative(dirname(sf.fileName), I18N);
  if (!path.startsWith(".")) path = `./${path}`;
  return { path, line: `import { ${[...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join(", ")} } from "${path}";\n` };
};

let changed = 0;
if (!CHECK) {
  for (const [sf, edits] of files) {
    let text = sf.getFullText();
    edits.sort((a, b) => b.start - a.start || b.end - a.end);
    for (const e of edits) text = text.slice(0, e.start) + e.text + text.slice(e.end);
    const names = needs.get(sf) ?? new Set();
    if (names.size) {
      const { path, line } = importLine(sf, names);
      const existing = new RegExp(`import \\{([^}]*)\\} from "${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}";\\n`).exec(text);
      if (existing) {
        const all = new Set([...existing[1].split(",").map((s) => s.trim()).filter(Boolean), ...names]);
        text = text.replace(existing[0], importLine(sf, all).line);
      } else {
        const imports = sf.statements.filter(ts.isImportDeclaration);
        // After the last import — found again in the edited text, by its own words.
        const anchor = imports.length ? imports[imports.length - 1].getText() : null;
        const at = anchor ? text.indexOf(anchor) + anchor.length + 1 : 0;
        text = text.slice(0, at) + line + text.slice(at);
      }
    }
    // The helper that made "3 pages" out of 3 and "page": gone once nothing calls it.
    const helper = "const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;\n";
    if (text.includes(helper) && text.split(/\bplural\(/).length === 1) text = text.replace(helper, "");
    writeFileSync(sf.fileName, text);
    changed += 1;
  }
  const sorted = Object.fromEntries(Object.entries(catalog).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  writeFileSync(CATALOG, `${JSON.stringify(sorted, null, 2)}\n`);
}

const summary = {
  messages: sites.length,
  files: files.size,
  keys: Object.keys(catalog).length,
  leftForAPerson: report.manual.length + report.module.length,
  memo: report.memo.length,
  review: report.review.length,
  compare: report.compare.length,
  fragments: report.fragments.length,
};
console.log(CHECK ? "check" : `rewrote ${changed} files`, JSON.stringify(summary));
if (REPORT) writeFileSync(REPORT, Object.entries(report).map(([k, v]) => `== ${k} (${v.length})\n${v.join("\n")}`).join("\n\n") + "\n\n== found\n" + sites.map((s) => `${where(s.node)}  ${s.text}`).join("\n") + "\n");
if (CHECK && (sites.length || report.manual.length || report.module.length)) {
  for (const s of sites.slice(0, 40)) console.log(`  ${where(s.node)}  ${s.text.slice(0, 90)}`);
  for (const m of [...report.manual, ...report.module].slice(0, 40)) console.log(`  ${m}`);
  process.exit(1);
}
