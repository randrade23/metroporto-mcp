import { strFromU8, unzipSync } from "fflate";
import { UpstreamError } from "../../lib/errors.js";

/** The operator's zip is 0.4 MB, 2.4 MB unpacked: these leave room to grow and stop a zip bomb. */
export const MAX_ZIP_BYTES = 8 * 1024 * 1024;
export const MAX_UNZIPPED_BYTES = 40 * 1024 * 1024;

export function unzipText(zip: Uint8Array, wanted: ReadonlySet<string>, maxBytes = MAX_UNZIPPED_BYTES): Map<string, string> {
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip, {
      filter: (f) => {
        if (!wanted.has(basename(f.name))) return false;
        // fflate allocates exactly this much per file, so checking the declared size bounds memory.
        total += f.originalSize;
        if (total > maxBytes) throw new UpstreamError("The GTFS zip is too large when unpacked.");
        return true;
      },
    });
  } catch (e) {
    if (e instanceof UpstreamError) throw e;
    throw new UpstreamError("The GTFS download is not a readable zip file.");
  }
  return new Map(Object.entries(files).map(([name, bytes]) => [basename(name), strFromU8(bytes)]));
}

const basename = (name: string) => name.slice(name.lastIndexOf("/") + 1);

/**
 * The newest file timestamp in the zip's central directory ("YYYY-MM-DDTHH:mm:ss", zone unknown): when the
 * publisher last wrote the data. It travels with the file, so it is comparable across sources.
 */
export function zipContentDate(zip: Uint8Array): string | null {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  for (let end = zip.length - 22; end >= 0 && end >= zip.length - 22 - 0xffff; end--) {
    if (v.getUint32(end, true) !== 0x06054b50) continue;
    let newest = 0;
    let at = v.getUint32(end + 16, true);
    for (let i = v.getUint16(end + 10, true); i > 0 && at + 46 <= zip.length; i--) {
      if (v.getUint32(at, true) !== 0x02014b50) break;
      newest = Math.max(newest, v.getUint32(at + 12, true)); // DOS date (high half) and time (low half)
      at += 46 + v.getUint16(at + 28, true) + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    if (!newest) return null;
    const p = (n: number) => String(n).padStart(2, "0");
    const year = 1980 + (newest >>> 25);
    return `${year}-${p((newest >>> 21) & 15)}-${p((newest >>> 16) & 31)}T${p((newest >>> 11) & 31)}:${p((newest >>> 5) & 63)}:${p((newest & 31) * 2)}`;
  }
  return null;
}
