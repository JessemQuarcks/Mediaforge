/**
 * A name as a PDF writes it ("/PANTONE#20186#20C"): its UTF-8 bytes, with
 * anything but plain printable characters — spaces, delimiters, `#` itself
 * and every byte past ASCII — written as `#` and two hex digits.
 */
export const pdfName = (value: string): string => {
  const bytes = new TextEncoder().encode(value.trim() || "Spot");
  let out = "/";
  for (const b of bytes) {
    const plain = b > 0x20 && b < 0x7f && !"#()<>[]{}/%".includes(String.fromCharCode(b));
    out += plain ? String.fromCharCode(b) : `#${b.toString(16).padStart(2, "0").toUpperCase()}`;
  }
  return out;
};
