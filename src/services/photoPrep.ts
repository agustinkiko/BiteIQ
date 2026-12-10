import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";

/** The AI gets at most this many pixels on the longest side. The server refuses more than 1280. */
export const PHOTO_SIDE = 1024;
/** The small copy the server keeps for Today and the diary. */
export const THUMBNAIL_SIDE = 240;

export class PhotoPrepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoPrepError";
  }
}

export type PreparedPhoto = {
  /** Base64 JPEG, without the data URL prefix. */
  image: string;
  thumbnail: string;
  /** For showing the photo on this device. */
  previewUri: string;
};

/**
 * Opens the camera or the photo library. On the web the camera is a file
 * input that asks the phone for its camera. Returns null when the person
 * cancels.
 */
export async function pickPhoto(source: "camera" | "library"): Promise<string | null> {
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 1 };
  if (source === "camera") {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      throw new PhotoPrepError("OpenBowl needs the camera to take a photo. Allow it in your phone's settings.");
    }
  }
  const result = source === "camera"
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets?.[0]) return null;
  return result.assets[0].uri;
}

/**
 * Shrinks a photo to 1024 px and a 240 px thumbnail, both new JPEGs. Drawing
 * on a canvas keeps only the pixels, so the location and camera details in
 * the original file are gone before upload.
 */
export async function preparePhoto(uri: string): Promise<PreparedPhoto> {
  if (Platform.OS !== "web" || typeof document === "undefined") {
    throw new PhotoPrepError(
      "This version of the app cannot shrink photos yet. Use OpenBowl in your browser for photos, or search and quick add here."
    );
  }
  const image = await loadImage(uri);
  const full = drawJpeg(image, PHOTO_SIDE, 0.8);
  return {
    image: full,
    thumbnail: drawJpeg(image, THUMBNAIL_SIDE, 0.7),
    previewUri: `data:image/jpeg;base64,${full}`
  };
}

/** True when this browser can find a barcode in a photo. */
export function canReadBarcodes(): boolean {
  return typeof (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector === "function";
}

type Detector = { detect: (source: HTMLImageElement) => Promise<{ rawValue: string }[]> };
type DetectorClass = new (options: { formats: string[] }) => Detector;

/** The first product barcode in a photo, or null. Needs `canReadBarcodes()`. */
export async function readBarcode(uri: string): Promise<string | null> {
  const BarcodeDetector = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (!BarcodeDetector) return null;
  const detector = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });
  const codes = await detector.detect(await loadImage(uri));
  return codes.map((code) => code.rawValue).find((value) => /^\d{8,14}$/.test(value)) ?? null;
}

function loadImage(uri: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new PhotoPrepError("That file is not a photo OpenBowl can open. Try a JPEG or PNG."));
    image.src = uri;
  });
}

function drawJpeg(image: HTMLImageElement, maxSide: number, quality: number): string {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new PhotoPrepError("This browser cannot shrink the photo. Try another browser.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}
