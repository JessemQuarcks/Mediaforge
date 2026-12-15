/**
 * Messages: text in the ICU MessageFormat style, as far as the editor uses
 * it.
 *
 *   {name}                                        a value
 *   {count, plural, one {…} other {…}}            by plural category (and =0, =1, …)
 *   {kind, select, layer {…} other {…}}           by value (a boolean is "true" / "false")
 *
 * Braces that are text are written '{' and '}'; an apostrophe is itself
 * (two are one, as in ICU). Every variant of a plural or select is a whole
 * phrase, so a translation is free to put its words in another order.
 */

export type MessageValue = string | number | boolean | null | undefined;
export type MessageParams = Record<string, MessageValue>;

type Part = string | { name: string } | { name: string; kind: "plural" | "select"; options: Record<string, Part[]> };

export class MessageSyntaxError extends Error {}

/** What a message needs to be put into words: its locale's plural rule and how it writes a number. */
export interface MessageLocale {
  plural: (n: number) => string;
  number: (n: number) => string;
}

const parse = (source: string): Part[] => {
  let at = 0;
  const fail = (what: string): never => {
    throw new MessageSyntaxError(`${what} at ${at} in “${source}”`);
  };
  const space = () => {
    while (at < source.length && /\s/.test(source[at])) at += 1;
  };
  const word = () => {
    const start = at;
    while (at < source.length && /[^\s,{}]/.test(source[at])) at += 1;
    if (at === start) fail("Expected a name");
    return source.slice(start, at);
  };

  /** Parts up to the closing brace of the variant they are in (or the end, at the top). */
  const parts = (nested: boolean): Part[] => {
    const out: Part[] = [];
    let text = "";
    const flush = () => {
      if (text) out.push(text);
      text = "";
    };
    while (at < source.length) {
      const c = source[at];
      if (c === "'") {
        const next = source[at + 1];
        if (next === "'") {
          text += "'";
          at += 2;
        } else if (next === "{" || next === "}") {
          const end = source.indexOf("'", at + 2);
          if (end < 0) fail("Unclosed quote");
          text += source.slice(at + 1, end);
          at = end + 1;
        } else {
          text += c;
          at += 1;
        }
      } else if (c === "{") {
        flush();
        at += 1;
        space();
        const name = word();
        space();
        if (source[at] === "}") {
          at += 1;
          out.push({ name });
          continue;
        }
        if (source[at] !== ",") fail("Expected , or }");
        at += 1;
        space();
        const kind = word();
        if (kind !== "plural" && kind !== "select") fail(`Unknown format “${kind}”`);
        space();
        if (source[at] !== ",") fail("Expected ,");
        at += 1;
        const options: Record<string, Part[]> = {};
        for (;;) {
          space();
          if (source[at] === "}") break;
          const key = word();
          space();
          if (source[at] !== "{") fail("Expected {");
          at += 1;
          options[key] = parts(true);
          if (source[at] !== "}") fail("Expected }");
          at += 1;
        }
        at += 1;
        if (!("other" in options)) fail("A plural or select needs an “other”");
        out.push({ name, kind: kind as "plural" | "select", options });
      } else if (c === "}") {
        if (!nested) fail("Unexpected }");
        break;
      } else {
        text += c;
        at += 1;
      }
    }
    flush();
    return out;
  };

  const out = parts(false);
  if (at < source.length) fail("Unexpected }");
  return out;
};

const write = (parts: Part[], params: MessageParams, locale: MessageLocale): string => {
  let out = "";
  for (const part of parts) {
    if (typeof part === "string") out += part;
    else if (!("kind" in part)) {
      const value = params[part.name];
      // A value that was never given shows as its name — plain to see, and never "undefined" on a label; one given as nothing is nothing.
      out += !(part.name in params) ? `{${part.name}}` : typeof value === "number" ? locale.number(value) : String(value ?? "");
    } else {
      const value = params[part.name];
      let option: Part[] | undefined;
      if (part.kind === "plural") {
        const n = Number(value);
        option = part.options[`=${n}`] ?? part.options[locale.plural(n)];
      } else option = part.options[String(value)];
      out += write(option ?? part.options.other, params, locale);
    }
  }
  return out;
};

export type CompiledMessage = (params: MessageParams | undefined, locale: MessageLocale) => string;

/** A message ready to be filled in. Throws `MessageSyntaxError` for one that can't be read. */
export const compileMessage = (source: string): CompiledMessage => {
  // Most messages are plain text: nothing to parse, nothing to fill in.
  if (!/[{}']/.test(source)) return () => source;
  const parts = parse(source);
  return (params, locale) => write(parts, params ?? {}, locale);
};

/** The names a message fills in, and how each is used: for checking a translation against its original. */
export const messageArguments = (source: string): Record<string, "value" | "plural" | "select"> => {
  const found: Record<string, "value" | "plural" | "select"> = {};
  const walk = (parts: Part[]) => {
    for (const part of parts) {
      if (typeof part === "string") continue;
      if ("kind" in part) {
        found[part.name] = part.kind;
        Object.values(part.options).forEach(walk);
      } else found[part.name] ??= "value";
    }
  };
  walk(parse(source));
  return found;
};

/** The plural variants a message spells out, per argument ("one", "other", "=0", …). */
export const pluralOptions = (source: string): Record<string, string[]> => {
  const found: Record<string, string[]> = {};
  const walk = (parts: Part[]) => {
    for (const part of parts) {
      if (typeof part === "string" || !("kind" in part)) continue;
      if (part.kind === "plural") found[part.name] = [...new Set([...(found[part.name] ?? []), ...Object.keys(part.options)])];
      Object.values(part.options).forEach(walk);
    }
  };
  walk(parse(source));
  return found;
};

/** Text as a message that says exactly that: its braces and telling apostrophes quoted. */
export const escapeMessage = (text: string): string => text.replace(/'(?=['{}])/g, "''").replace(/[{}]/g, "'$&'");
