import { SAMPLE_PLATE_JPEG_BASE64 } from "../../src/modules/ai/samplePhoto.js";

/** The sample plate with an EXIF block holding a GPS position, as a phone writes it. */
export function jpegWithLocation(): Buffer {
  const plain = Buffer.from(SAMPLE_PLATE_JPEG_BASE64, "base64");
  const exif = Buffer.concat([Buffer.from("Exif\0\0", "binary"), Buffer.from("GPSLatitude 14.5995 N GPSLongitude 120.9842 E")]);
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = 0xe1;
  header.writeUInt16BE(exif.length + 2, 2);
  const comment = Buffer.from("taken at home");
  const commentHeader = Buffer.from([0xff, 0xfe, 0, comment.length + 2]);
  return Buffer.concat([plain.subarray(0, 2), header, exif, commentHeader, comment, plain.subarray(2)]);
}
