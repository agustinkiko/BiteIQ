import { describe, expect, it } from "vitest";

import { cleanJpeg, JpegError } from "../../src/modules/ai/jpeg.js";
import { mealPhotoRequest, mealWordsRequest, type PromptFacts } from "../../src/modules/ai/prompt.js";
import { createUserRateLimiter } from "../../src/modules/ai/rateLimit.js";
import { SAMPLE_PLATE_JPEG_BASE64 } from "../../src/modules/ai/samplePhoto.js";
import { createSecretBox } from "../../src/modules/ai/secretBox.js";
import { jpegWithLocation } from "../support/jpeg.js";

describe("what the model gets", () => {
  it("builds the prompt from the meal, the person's words and usual portions only", () => {
    // A caller that passes a whole profile still sends only the allowed facts.
    const everything = {
      mealType: "lunch",
      words: "with extra sauce",
      usualPortions: [{ food: "White rice, cooked", grams: 180 }],
      name: "Jo Rivera",
      email: "jo@example.test",
      weightKg: 82.5,
      goal: "lose 0.5 kg a week",
      diary: ["Secret breakfast burrito"],
    } as PromptFacts;

    const request = mealPhotoRequest(everything, "IMAGE");
    const sent = JSON.stringify(request);

    expect(request.text).toBe(
      'This is a photo of their lunch.\nThey added: "with extra sauce"\nTheir usual portions, when you see these foods:\n- White rice, cooked: 180 g',
    );
    for (const secret of ["Jo Rivera", "jo@example.test", "82.5", "lose 0.5", "burrito"]) {
      expect(sent).not.toContain(secret);
    }
  });

  it("puts the person's words for \"Tell me in words\" in quotes, after the facts", () => {
    const request = mealWordsRequest({ mealType: "dinner", words: "beef stew, about two cups", usualPortions: [] });
    expect(request.imageJpegBase64).toBeUndefined();
    expect(request.text).toBe(
      'There is no photo. The person describes their dinner.\nTheir words: "beef stew, about two cups"',
    );
  });
});

describe("API key encryption", () => {
  const owner = "4c1d2f0e-1111-4a2b-9c3d-000000000001";

  it("opens what it sealed, with a fresh nonce each time", () => {
    const box = createSecretBox("local-test-secret-with-enough-length");
    const first = box.seal("sk-or-v1-abcdef1234", owner);
    const second = box.seal("sk-or-v1-abcdef1234", owner);

    expect(first).not.toBe(second);
    expect(first).not.toContain("abcdef1234");
    expect(first.startsWith("v1.")).toBe(true);
    expect(box.open(first, owner)).toBe("sk-or-v1-abcdef1234");
    expect(box.open(second, owner)).toBe("sk-or-v1-abcdef1234");
  });

  it("does not open for another person or under another server secret", () => {
    const sealed = createSecretBox("secret-one-secret-one-secret-one").seal("sk-test-key-1", owner);
    expect(() => createSecretBox("secret-one-secret-one-secret-one").open(sealed, "someone-else")).toThrow();
    expect(() => createSecretBox("secret-two-secret-two-secret-two").open(sealed, owner)).toThrow();
  });

  it("does not open a changed ciphertext", () => {
    const box = createSecretBox("local-test-secret-with-enough-length");
    const sealed = box.seal("sk-test-key-1", owner);
    const bytes = Buffer.from(sealed.slice(3), "base64");
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
    expect(() => box.open(`v1.${bytes.toString("base64")}`, owner)).toThrow();
  });
});

describe("photo cleaning", () => {
  it("removes EXIF, GPS and comments and keeps the picture", () => {
    const withLocation = jpegWithLocation();
    expect(withLocation.includes("GPSLatitude")).toBe(true);

    const clean = cleanJpeg(withLocation, 1280);

    expect(clean.bytes.includes("Exif")).toBe(false);
    expect(clean.bytes.includes("GPSLatitude")).toBe(false);
    expect(clean.bytes.includes("taken at home")).toBe(false);
    // Only metadata went: the same photo without the added block cleans to the same bytes.
    expect(clean.bytes.equals(cleanJpeg(Buffer.from(SAMPLE_PLATE_JPEG_BASE64, "base64"), 1280).bytes)).toBe(true);
    expect(clean.bytes.subarray(-2).equals(Buffer.from([0xff, 0xd9]))).toBe(true);
    expect([clean.width, clean.height]).toEqual([512, 512]);
  });

  it("refuses a photo that is not a JPEG", () => {
    expect(() => cleanJpeg(Buffer.from("\x89PNG\r\n\x1a\n0000", "binary"), 1280)).toThrow(JpegError);
    expect(() => cleanJpeg(Buffer.from([0xff, 0xd8, 0xff]), 1280)).toThrow(JpegError);
  });

  it("refuses a photo bigger than the limit, so full camera photos never reach a model", () => {
    expect(() => cleanJpeg(Buffer.from(SAMPLE_PLATE_JPEG_BASE64, "base64"), 320)).toThrow(
      "The photo is too large. Shrink it to 320 pixels on the longest side.",
    );
  });
});

describe("photo read limit", () => {
  it("allows a few reads a minute per person, then waits for the window to pass", () => {
    let time = 0;
    const limiter = createUserRateLimiter({ max: 2, windowMs: 60_000, now: () => time });
    expect(limiter.take("a")).toBe(true);
    expect(limiter.take("a")).toBe(true);
    expect(limiter.take("a")).toBe(false);
    expect(limiter.take("b")).toBe(true);
    time = 60_001;
    expect(limiter.take("a")).toBe(true);
  });
});
