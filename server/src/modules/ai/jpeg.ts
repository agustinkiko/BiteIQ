/**
 * Checks that bytes are a JPEG and drops every metadata segment (EXIF with
 * GPS location, XMP, ICC profiles, comments) before the photo is stored or
 * sent to a model. The app already re-encodes photos, which drops EXIF; this
 * makes the server enforce it for any client.
 */
export interface CleanJpeg {
  bytes: Buffer;
  width: number;
  height: number;
}

export class JpegError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "JpegError";
  }
}

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP0 = 0xe0;
const COM = 0xfe;

export function cleanJpeg(input: Buffer, maxSide: number): CleanJpeg {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== SOI) {
    throw new JpegError("The photo must be a JPEG.");
  }

  const kept: Buffer[] = [input.subarray(0, 2)];
  let width = 0;
  let height = 0;
  let offset = 2;
  while (offset < input.length) {
    if (input[offset] !== 0xff) throw new JpegError("The photo is not a readable JPEG.");
    const marker = input[offset + 1];
    if (marker === undefined) throw new JpegError("The photo is not a readable JPEG.");
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === EOI) {
      kept.push(input.subarray(offset, offset + 2));
      break;
    }
    if (offset + 4 > input.length) throw new JpegError("The photo is not a readable JPEG.");
    const length = input.readUInt16BE(offset + 2);
    const end = offset + 2 + length;
    if (length < 2 || end > input.length) throw new JpegError("The photo is not a readable JPEG.");

    if (isFrameHeader(marker)) {
      if (length < 7) throw new JpegError("The photo is not a readable JPEG.");
      height = input.readUInt16BE(offset + 5);
      width = input.readUInt16BE(offset + 7);
    }

    const isMetadata = (marker > APP0 && marker <= 0xef) || marker === COM;
    if (!isMetadata) kept.push(input.subarray(offset, end));

    if (marker === SOS) {
      // The compressed scan runs to the end marker. Keep it as it is.
      kept.push(input.subarray(end));
      break;
    }
    offset = end;
  }

  if (width === 0 || height === 0) throw new JpegError("The photo is not a readable JPEG.");
  if (width > maxSide || height > maxSide) {
    throw new JpegError(`The photo is too large. Shrink it to ${maxSide} pixels on the longest side.`);
  }
  return { bytes: Buffer.concat(kept), width, height };
}

/** SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC). */
function isFrameHeader(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}
