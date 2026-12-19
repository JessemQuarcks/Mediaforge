/**
 * The parts of a PDF/X-4 file that are not drawing: an embedded font and
 * the map from its glyphs back to text, the document's metadata (the XMP
 * packet and the information dictionary, which have to agree), and the text
 * strings and dates those are written in.
 */
import type { PressFont } from "./sfnt";

/** The PDF/X version this writer makes, as the file states it. */
// i18n-ignore
export const PDFX_VERSION = "PDF/X-4";

const hex = (n: number, digits: number) => n.toString(16).toUpperCase().padStart(digits, "0");

/* -------------------------------------------------------------------------
 * Strings and dates
 * ---------------------------------------------------------------------- */

/** Text as a PDF text string: plain where it is ASCII, UTF-16 (with its byte order mark) where it is not. */
export const pdfTextString = (value: string): string => {
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ");
  if (/^[\x20-\x7e]*$/.test(clean)) return `(${clean.replace(/[\\()]/g, "\\$&")})`;
  let out = "<FEFF";
  for (let i = 0; i < clean.length; i += 1) out += hex(clean.charCodeAt(i), 4);
  return `${out}>`;
};

const two = (n: number) => String(n).padStart(2, "0");

/** A moment as a PDF date, in universal time: D:YYYYMMDDHHmmSSZ. */
export const pdfDate = (at: Date): string =>
  `D:${at.getUTCFullYear()}${two(at.getUTCMonth() + 1)}${two(at.getUTCDate())}${two(at.getUTCHours())}${two(at.getUTCMinutes())}${two(at.getUTCSeconds())}Z`;

/** The same moment as XMP writes it. */
export const xmpDate = (at: Date): string =>
  `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}T${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())}Z`;

/* -------------------------------------------------------------------------
 * Metadata
 * ---------------------------------------------------------------------- */

export interface PressMeta {
  title: string;
  created: Date;
  /** The program the design was made in, and the one that wrote the file. */
  creator: string;
  producer: string;
  /** 32 hex digits: the file's identifier. */
  id: string;
}

const xmlText = (text: string) =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const uuid = (id: string) => `uuid:${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20, 32)}`.toLowerCase();

/**
 * The XMP packet: what the information dictionary says, said again the way
 * PDF/X-4 reads it — with the conformance it claims (`pdfxid`), that the
 * file is not trapped, and the identifiers of the document and this version
 * of it. UTF-8, uncompressed, with room left to edit it in place.
 */
export const xmpPacket = (meta: PressMeta): Uint8Array => {
  const date = xmpDate(meta.created);
  const xml =
    `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n` +
    `<x:xmpmeta xmlns:x="adobe:ns:meta/">\n` +
    ` <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n` +
    `  <rdf:Description rdf:about=""\n` +
    `    xmlns:dc="http://purl.org/dc/elements/1.1/"\n` +
    `    xmlns:xmp="http://ns.adobe.com/xap/1.0/"\n` +
    `    xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"\n` +
    `    xmlns:pdf="http://ns.adobe.com/pdf/1.3/"\n` +
    `    xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/">\n` +
    `   <dc:format>application/pdf</dc:format>\n` +
    `   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlText(meta.title)}</rdf:li></rdf:Alt></dc:title>\n` +
    `   <xmp:CreateDate>${date}</xmp:CreateDate>\n` +
    `   <xmp:ModifyDate>${date}</xmp:ModifyDate>\n` +
    `   <xmp:MetadataDate>${date}</xmp:MetadataDate>\n` +
    `   <xmp:CreatorTool>${xmlText(meta.creator)}</xmp:CreatorTool>\n` +
    `   <xmpMM:DocumentID>${uuid(meta.id)}</xmpMM:DocumentID>\n` +
    `   <xmpMM:InstanceID>${uuid(meta.id)}</xmpMM:InstanceID>\n` +
    `   <xmpMM:VersionID>1</xmpMM:VersionID>\n` +
    `   <xmpMM:RenditionClass>default</xmpMM:RenditionClass>\n` +
    `   <pdf:Producer>${xmlText(meta.producer)}</pdf:Producer>\n` +
    `   <pdf:Trapped>False</pdf:Trapped>\n` +
    `   <pdfxid:GTS_PDFXVersion>${PDFX_VERSION}</pdfxid:GTS_PDFXVersion>\n` +
    `  </rdf:Description>\n` +
    ` </rdf:RDF>\n` +
    `</x:xmpmeta>\n` +
    `${`${" ".repeat(99)}\n`.repeat(10)}` +
    `<?xpacket end="w"?>`;
  return new TextEncoder().encode(xml);
};

/** The information dictionary: the same facts as the XMP packet. */
export const infoDictionary = (meta: PressMeta): string => {
  const date = pdfDate(meta.created);
  return (
    `<< /Title ${pdfTextString(meta.title)} /Creator ${pdfTextString(meta.creator)} /Producer ${pdfTextString(meta.producer)} ` +
    `/CreationDate (${date}) /ModDate (${date}) /Trapped /False /GTS_PDFXVersion (${PDFX_VERSION}) >>`
  );
};

/* -------------------------------------------------------------------------
 * Fonts
 * ---------------------------------------------------------------------- */

/** The glyphs of a font the pages use, each with the text it stands for. */
export type UsedGlyphs = Map<number, string>;

/** Glyph numbers back to text, for searching and copying: a ToUnicode CMap. */
export const toUnicodeMap = (used: UsedGlyphs): string => {
  const entries = [...used.entries()].filter(([glyph]) => glyph > 0).sort((a, b) => a[0] - b[0]);
  const utf16 = (text: string) => {
    let out = "";
    for (let i = 0; i < text.length; i += 1) out += hex(text.charCodeAt(i), 4);
    return out;
  };
  const blocks: string[] = [];
  for (let i = 0; i < entries.length; i += 100) {
    const block = entries.slice(i, i + 100);
    // i18n-ignore: CMap operators.
    blocks.push(`${block.length} beginbfchar\n${block.map(([glyph, text]) => `<${hex(glyph, 4)}> <${utf16(text)}>`).join("\n")}\nendbfchar`);
  }
  // i18n-ignore: a CMap, in PostScript.
  return (
    `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n` +
    // i18n-ignore
    `/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n` +
    `/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n` +
    // i18n-ignore
    `1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n` +
    `${blocks.join("\n")}\n` +
    `endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n`
  );
};

/** The widths of the glyphs used, in thousandths of the em, as a CID font's /W array: runs of consecutive glyphs together. */
export const widthsArray = (font: PressFont, used: UsedGlyphs): string => {
  const glyphs = [...used.keys()].sort((a, b) => a - b);
  const width = (g: number) => Math.round((font.advanceOf(g) * 1000) / font.unitsPerEm);
  const runs: string[] = [];
  for (let i = 0; i < glyphs.length; ) {
    let j = i;
    while (j + 1 < glyphs.length && glyphs[j + 1] === glyphs[j] + 1) j += 1;
    runs.push(`${glyphs[i]} [${glyphs.slice(i, j + 1).map(width).join(" ")}]`);
    i = j + 1;
  }
  return `[${runs.join(" ")}]`;
};

/**
 * A font, embedded whole: a composite (Type 0) font whose character codes
 * are the font's own glyph numbers (Identity-H), so any character it has
 * can be set. Adds the font program, its descriptor, the CID font and the
 * ToUnicode map as objects, and returns the body of the Type 0 font itself.
 */
export const embeddedFont = async (
  font: PressFont,
  used: UsedGlyphs,
  add: (body: string, stream?: Uint8Array) => number,
  compress: (bytes: Uint8Array) => Promise<Uint8Array>
): Promise<string> => {
  const k = 1000 / font.unitsPerEm;
  const cff = font.flavor === "cff";
  const program = await compress(font.bytes);
  const file = add(
    cff ? `<< /Subtype /OpenType /Filter /FlateDecode /Length ${program.length} >>` : `<< /Length1 ${font.bytes.length} /Filter /FlateDecode /Length ${program.length} >>`,
    program
  );
  // Symbolic: its glyphs are reached by number, not through a standard encoding.
  const flags = 4 | (font.fixedPitch ? 1 : 0) | (font.italic ? 64 : 0);
  const descriptor = add(
    `<< /Type /FontDescriptor /FontName /${font.name} /Flags ${flags} /FontBBox [${font.bbox.map((v) => Math.round(v * k)).join(" ")}] ` +
      `/ItalicAngle ${Math.round(font.italicAngle * 100) / 100} /Ascent ${Math.round(font.ascent * k)} /Descent ${Math.round(font.descent * k)} ` +
      // i18n-ignore: PDF names.
      `/CapHeight ${Math.round(font.capHeight * k)} /StemV ${Math.round(50 + (font.weight / 65) ** 2)} /${cff ? "FontFile3" : "FontFile2"} ${file} 0 R >>`
  );
  const cid = add(
    // i18n-ignore: PDF names.
    `<< /Type /Font /Subtype /${cff ? "CIDFontType0" : "CIDFontType2"} /BaseFont /${font.name} ` +
      `/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R ` +
      `/DW 1000 /W ${widthsArray(font, used)}${cff ? "" : " /CIDToGIDMap /Identity"} >>`
  );
  const map = new TextEncoder().encode(toUnicodeMap(used));
  const unicode = add(`<< /Length ${map.length} >>`, map);
  return `<< /Type /Font /Subtype /Type0 /BaseFont /${font.name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${unicode} 0 R >>`;
};
