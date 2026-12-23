/** The `hyphen` package (Liang's algorithm, TeX's patterns) ships no types for the parts used here. */
declare module "hyphen/hyphen.js" {
  interface HyphenatorOptions {
    hyphenChar?: string;
    minWordLength?: number;
    /** Leave HTML tags alone. Default true: off here, where text is text. */
    html?: boolean;
    exceptions?: string[];
  }
  const createHyphenator: (patterns: unknown, options?: HyphenatorOptions) => (text: string) => string;
  export default createHyphenator;
}

declare module "hyphen/patterns/*" {
  const patterns: unknown;
  export default patterns;
}
