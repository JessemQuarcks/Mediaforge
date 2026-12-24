/**
 * The last check before a PDF/X-4 file is written: the document as it has
 * been assembled, object by object, held against the rules of the standard
 * (ISO 15930-7) that a file can break. What the file *contains* is the
 * writer's doing, so a failure here is a fault in the writer, not in the
 * design — and the file is not written rather than written wrong.
 *
 * Checked: the version and the file identifier; the information dictionary
 * and the XMP packet, and that they agree; one PDF/X output intent with a
 * CMYK output profile inside; every page's boxes; every font embedded; no
 * device RGB anywhere (objects and page content); nothing a PDF/X file may
 * not hold (encryption, scripts, LZW, transfer functions…); pictures in
 * colour spaces a press has; and every separation's name standing for one
 * colour only.
 */
import type { PdfDoc } from "../vector/pdf";
import { PDFX_VERSION } from "./embed";
import { tr } from "../../i18n";

export interface Violation {
  /** A short, fixed name for the rule broken. */
  rule: string;
  /** What is wrong, for a person. */
  message: string;
}

const latin1 = (bytes: Uint8Array) => {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
};

const ref = (body: string, key: string): number | null => {
  const m = new RegExp(`/${key}\\s+(\\d+)\\s+0\\s+R`).exec(body);
  return m ? Number(m[1]) : null;
};

const box = (body: string, key: string): [number, number, number, number] | null => {
  const m = new RegExp(`/${key}\\s*\\[\\s*(-?[\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)\\s+(-?[\\d.]+)\\s*\\]`).exec(body);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] : null;
};

/** `inner` lies within `outer`, to a hundredth of a point. */
const within = (inner: readonly number[], outer: readonly number[]) =>
  inner[0] >= outer[0] - 0.01 && inner[1] >= outer[1] - 0.01 && inner[2] <= outer[2] + 0.01 && inner[3] <= outer[3] + 0.01;

/** Names a PDF/X-4 file may not hold, wherever they stand. */
// i18n-ignore
const FORBIDDEN = ["DeviceRGB", "CalRGB", "LZWDecode", "JavaScript", "JS", "Launch", "Encrypt", "OPI", "TR", "TR2", "HTP", "EmbeddedFile", "Movie", "Sound", "Alternates", "PS"];

/** The colour spaces a picture may be in. */
const IMAGE_SPACE = /\/ColorSpace\s*(\/DeviceCMYK|\/DeviceGray|\[\s*\/(Separation|DeviceN|ICCBased|Indexed)\b)/;

/** A profile's header: an output ("prtr") profile for CMYK, ICC version 4 or before. */
export const outputProfileProblem = (profile: Uint8Array): string | null => {
  const text = (at: number) => String.fromCharCode(profile[at], profile[at + 1], profile[at + 2], profile[at + 3]);
  if (profile.length < 132 || text(36) !== "acsp") return tr("pdfx.conformance.theOutputProfileIsNotAnIcc");
  if (text(12) !== "prtr" || text(16) !== "CMYK") return tr("pdfx.conformance.theOutputProfileIsNotACmyk");
  if (profile[8] > 4) return tr("pdfx.conformance.theOutputProfileIsANewerVersion");
  return null;
};

/**
 * Everything about the document that breaks PDF/X-4; none when it conforms.
 * `profile` is the output intent's ICC profile as it went in (uncompressed).
 */
export const checkPdfX = (doc: PdfDoc, profile: Uint8Array): Violation[] => {
  const out: Violation[] = [];
  const fail = (rule: string, message: string) => out.push({ rule, message });
  const object = (id: number | null) => (id ? doc.objects[id - 1] : undefined);

  if (doc.version !== "1.6") fail("version", tr("pdfx.conformance.theFileIsNotPdf16"));
  if (!doc.id || !/^[0-9A-F]{32}$/i.test(doc.id)) fail("id", tr("pdfx.conformance.theFileHasNoIdentifier"));

  /* ---------- information dictionary and metadata ---------- */
  const info = object(doc.info ?? null)?.body ?? "";
  const infoDate = (key: string) => new RegExp(`/${key}\\s*\\(D:(\\d{14})`).exec(info)?.[1] ?? null;
  if (!/\/Title\s*[(<]/.test(info) || !infoDate("CreationDate") || !infoDate("ModDate")) fail("info", tr("pdfx.conformance.theInformationDictionaryLacksItsTitle"));
  if (!/\/Trapped\s*\/(True|False)\b/.test(info)) fail("trapped", tr("pdfx.conformance.theFileDoesNotSayWhether"));

  const catalog = object(doc.root)?.body ?? "";
  const metadata = object(ref(catalog, "Metadata"));
  if (!metadata?.stream || !/\/Type\s*\/Metadata/.test(metadata.body) || /\/Filter/.test(metadata.body)) fail("metadata", tr("pdfx.conformance.theFileHasNoXmpMetadata"));
  else {
    const xmp = new TextDecoder().decode(metadata.stream);
    const tag = (name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xmp)?.[1] ?? null;
    if (tag("pdfxid:GTS_PDFXVersion") !== PDFX_VERSION) fail("version-id", tr("pdfx.conformance.theMetadataDoesNotClaimPdfx4"));
    if (!/^(True|False)$/.test(tag("pdf:Trapped") ?? "")) fail("trapped", tr("pdfx.conformance.theFileDoesNotSayWhether"));
    for (const name of ["xmp:CreateDate", "xmp:ModifyDate", "xmp:MetadataDate", "xmpMM:DocumentID", "xmpMM:VersionID", "xmpMM:RenditionClass"]) {
      if (!tag(name)) fail("metadata", tr("pdfx.conformance.theMetadataLacksName", { name }));
    }
    if (!/<dc:title>\s*<rdf:Alt>\s*<rdf:li[^>]*>[^<]*<\/rdf:li>/.test(xmp)) fail("metadata", tr("pdfx.conformance.theMetadataLacksName", { name: "dc:title" }));
    // The two say the same thing: the dates, to the second.
    const digits = (value: string | null) => (value ?? "").replace(/\D/g, "").slice(0, 14);
    if (digits(tag("xmp:CreateDate")) !== infoDate("CreationDate") || digits(tag("xmp:ModifyDate")) !== infoDate("ModDate")) fail("metadata-sync", tr("pdfx.conformance.theMetadataAndTheInformationDictionary"));
  }

  /* ---------- output intent ---------- */
  const intents = [...catalog.matchAll(/\/S\s*\/GTS_PDFX\b/g)].length;
  if (intents !== 1) fail("output-intent", tr("pdfx.conformance.theFileNeedsExactlyOneOutput"));
  if (!/\/OutputConditionIdentifier\s*[(<]/.test(catalog)) fail("output-intent", tr("pdfx.conformance.theOutputIntentDoesNotName"));
  const icc = object(ref(catalog, "DestOutputProfile"));
  if (!icc?.stream?.length || !/\/N\s+4\b/.test(icc.body)) fail("output-profile", tr("pdfx.conformance.theOutputIntentCarriesNoCmyk"));
  const profileProblem = outputProfileProblem(profile);
  if (profileProblem) fail("output-profile", profileProblem);

  /* ---------- objects ---------- */
  const separations = new Map<string, string>();
  let pages = 0;
  doc.objects.forEach((o, index) => {
    const id = index + 1;
    const { body } = o;
    // A font or an ink may be called anything: its own name is not a keyword.
    const keywords = body.replace(/\/(BaseFont|FontName|Separation)\s*\/[^\s/[\]<>()]+/g, "/$1");
    for (const name of FORBIDDEN) if (new RegExp(`/${name}(?![A-Za-z0-9])`).test(keywords)) fail("forbidden", tr("pdfx.conformance.objectIdHoldsName", { id, name }));

    if (/\/Type\s*\/Page(?![A-Za-z])/.test(body)) {
      pages += 1;
      const media = box(body, "MediaBox");
      const trim = box(body, "TrimBox");
      const art = box(body, "ArtBox");
      const bleed = box(body, "BleedBox");
      if (!media) fail("page-boxes", tr("pdfx.conformance.pageNHasNoMediaBox", { n: pages }));
      else if (Boolean(trim) === Boolean(art)) fail("page-boxes", tr("pdfx.conformance.pageNNeedsATrimBox", { n: pages }));
      else {
        const inner = (trim ?? art) as number[];
        if (bleed && !within(bleed, media)) fail("page-boxes", tr("pdfx.conformance.pageNBleedOutsidePage", { n: pages }));
        if (!within(inner, bleed ?? media)) fail("page-boxes", tr("pdfx.conformance.pageNTrimOutsideBleed", { n: pages }));
      }
    }

    if (/\/Type\s*\/Font(?![A-Za-z])/.test(body)) {
      const subtype = /\/Subtype\s*\/(\w+)/.exec(body)?.[1] ?? "";
      const name = /\/BaseFont\s*\/([^\s/>]+)/.exec(body)?.[1] ?? String(id);
      if (subtype === "Type0") {
        const descendant = object(Number(/\/DescendantFonts\s*\[\s*(\d+)\s+0\s+R/.exec(body)?.[1] ?? 0) || null)?.body ?? "";
        const descriptor = object(ref(descendant, "FontDescriptor"))?.body ?? "";
        const file = object(ref(descriptor, "FontFile2") ?? ref(descriptor, "FontFile3") ?? ref(descriptor, "FontFile"));
        if (!file?.stream?.length) fail("font", tr("pdfx.conformance.theFontNameIsNotEmbedded", { name }));
        if (!ref(body, "ToUnicode")) fail("font", tr("pdfx.conformance.theFontNameHasNoToUnicode", { name }));
      } else if (!subtype.startsWith("CIDFontType")) {
        // A simple font: its program has to be there all the same.
        const descriptor = object(ref(body, "FontDescriptor"))?.body ?? "";
        const file = object(ref(descriptor, "FontFile") ?? ref(descriptor, "FontFile2") ?? ref(descriptor, "FontFile3"));
        if (!file?.stream?.length) fail("font", tr("pdfx.conformance.theFontNameIsNotEmbedded", { name }));
      }
    }

    if (/\/Subtype\s*\/Image(?![A-Za-z])/.test(body)) {
      if (!IMAGE_SPACE.test(body)) fail("image", tr("pdfx.conformance.pictureIdIsNotInAPress", { id }));
      if (!/\/BitsPerComponent\s+(1|8|16)\b/.test(body)) fail("image", tr("pdfx.conformance.pictureIdHasAnOddDepth", { id }));
      const filter = /\/Filter\s*\/(\w+)/.exec(body)?.[1];
      if (filter && !["FlateDecode", "DCTDecode", "JPXDecode", "CCITTFaxDecode", "JBIG2Decode", "RunLengthDecode"].includes(filter)) fail("image", tr("pdfx.conformance.objectIdHoldsName", { id, name: filter }));
    }

    // Page content and forms are plain text here: device RGB is a matter of two operators.
    if (o.stream && !/\/Filter|\/Subtype\s*\/Image|\/Type\s*\/Metadata/.test(body)) {
      const text = latin1(o.stream);
      if (!text.includes("begincmap") && /(^|\s)(rg|RG)(\s|$)/.test(text)) fail("rgb", tr("pdfx.conformance.objectIdPaintsInDeviceRgb", { id }));
    }

    for (const m of body.matchAll(/\/Separation\s*(\/[^\s/[\]<>]+)\s*\/DeviceCMYK\s*<<[^>]*\/C1\s*\[([^\]]*)\]/g)) {
      const name = m[1];
      const colour = m[2].trim().replace(/\s+/g, " ");
      const before = separations.get(name);
      if (before === undefined) separations.set(name, colour);
      else if (before !== colour) fail("separation", tr("pdfx.conformance.theSeparationNameStandsForTwo", { name: name.slice(1) }));
    }
  });
  if (pages === 0) fail("page-boxes", tr("pdfx.conformance.theFileHasNoPages"));

  // Each rule once, however many objects break it the same way.
  const seen = new Set<string>();
  return out.filter((v) => !seen.has(v.message) && seen.add(v.message));
};
