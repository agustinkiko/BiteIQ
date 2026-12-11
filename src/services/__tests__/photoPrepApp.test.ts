import * as ImageManipulator from "expo-image-manipulator";
import { Platform } from "react-native";

import { PhotoPrepError, preparePhoto } from "@/services/photoPrep";

jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  manipulateAsync: jest.fn()
}));

const manipulate = jest.mocked(ImageManipulator.manipulateAsync);
const originalOS = Platform.OS;

beforeEach(() => {
  manipulate.mockReset();
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => "android" });
});

afterEach(() => {
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => originalOS });
});

it("re-encodes a camera photo as a 1024 px JPEG and a 240 px thumbnail", async () => {
  manipulate.mockImplementation(async (uri, actions = [], options = {}) => {
    const resize = actions[0] && "resize" in actions[0] ? actions[0].resize : undefined;
    const width = resize?.width ?? 4000;
    return { uri, width, height: (width * 3) / 4, ...(options.base64 ? { base64: `JPEG${width}` } : {}) };
  });

  const photo = await preparePhoto("file:///camera/plate.jpg");

  expect(photo).toEqual({ image: "JPEG1024", thumbnail: "JPEG240", previewUri: "data:image/jpeg;base64,JPEG1024" });
  expect(manipulate).toHaveBeenCalledWith(
    "file:///camera/plate.jpg",
    [{ resize: { width: 1024 } }],
    expect.objectContaining({ format: "jpeg", base64: true })
  );
});

it("keeps a tall photo's longest side at 1024 px", async () => {
  manipulate.mockResolvedValue({ uri: "u", width: 1500, height: 3000, base64: "x" });

  await preparePhoto("file:///tall.jpg");

  expect(manipulate).toHaveBeenCalledWith("file:///tall.jpg", [{ resize: { width: 512 } }], expect.anything());
});

it("says so when the file is not a photo", async () => {
  manipulate.mockRejectedValue(new Error("decode failed"));

  await expect(preparePhoto("file:///notes.pdf")).rejects.toBeInstanceOf(PhotoPrepError);
});
