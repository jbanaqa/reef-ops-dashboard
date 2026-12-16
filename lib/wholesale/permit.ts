import { createHash } from "node:crypto";

export const MAX_PERMIT_BYTES = 10 * 1024 * 1024;
const types = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  rtf: "application/rtf",
};

export function permitExtension(mime: string) {
  return Object.entries(types).find(([, value]) => value === mime)?.[0] ?? "bin";
}

// These are admission checks, not malware scanning. Never render a permit as site content.
function detect(data: Buffer, historical: boolean): keyof typeof types | undefined {
  const head = data.toString("latin1", 0, 16);
  if (/^%PDF-\d\.\d/.test(head) && data.subarray(-2048).includes("%%EOF")) return "pdf";
  if (head.startsWith("\xff\xd8\xff") && data.lastIndexOf(Buffer.from([255, 217])) > 3) return "jpg";
  if (head.startsWith("\x89PNG\r\n\x1a\n") && head.endsWith("IHDR") && data.subarray(-32).includes("IEND")) return "png";
  if (head.startsWith("RIFF") && /^WEBPVP8[ LX]/.test(head.slice(8)) && data.readUInt32LE(4) + 8 === data.length) return "webp";
  if (/^ftyp(?:heic|heix|hevc|hevx|mif1)/.test(head.slice(4)) && data.includes("mdat")) return "heic";
  if (historical) {
    if (head.startsWith("{\\rtf")) return "rtf";
    if (head.startsWith("PK\x03\x04") && data.includes("[Content_Types].xml")) {
      if (data.includes("word/document.xml")) return "docx";
      if (data.includes("xl/workbook.xml")) return "xlsx";
    }
  }
}

export function readPermit(data: Buffer, extension: string, historical = false) {
  if (!data.length || data.length > MAX_PERMIT_BYTES) throw new Error("Invalid file size.");
  const ext = extension.replace(/^\./, "").toLowerCase().replace(/^jpeg$/, "jpg");
  const kind = detect(data, historical);
  if (!kind || ext !== kind) throw new Error("Invalid permit type.");
  return {
    mime: types[kind],
    sha256: createHash("sha256").update(data).digest("hex"),
    bytes: new Uint8Array(data),
  };
}
