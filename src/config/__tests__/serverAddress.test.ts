import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import {
  apiBaseUrl,
  checkServer,
  parseServerAddress,
  saveServerForNextStart,
  STORED_API_URL_KEY
} from "@/config/serverAddress";

jest.mock("expo-secure-store", () => ({
  getItem: jest.fn(() => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined)
}));

const originalOS = Platform.OS;
const getItem = jest.mocked(SecureStore.getItem);

function onPlatform(os: typeof Platform.OS) {
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => os });
}

afterEach(() => {
  onPlatform(originalOS);
  jest.clearAllMocks();
});

describe("which server the app talks to", () => {
  it("uses the built-in address until a person picks another", () => {
    onPlatform("android");
    expect(apiBaseUrl()).toBe("https://biteiq.test/api");
  });

  it("uses the stored address in the native app", () => {
    onPlatform("android");
    getItem.mockReturnValue("https://diary.example.test/api");
    expect(apiBaseUrl()).toBe("https://diary.example.test/api");
  });

  it("ignores any stored address on the web", () => {
    onPlatform("web");
    getItem.mockReturnValue("https://diary.example.test/api");
    expect(apiBaseUrl()).toBe("https://biteiq.test/api");
    expect(getItem).not.toHaveBeenCalled();
  });
});

describe("reading a typed address", () => {
  it.each([
    ["diary.example.test", "https://diary.example.test"],
    [" https://diary.example.test/some/page ", "https://diary.example.test"],
    ["http://192.168.1.20:4000", "http://192.168.1.20:4000"],
    ["http://nas.local", "http://nas.local"]
  ])("accepts %j as %s", (input, origin) => {
    expect(parseServerAddress(input)).toEqual({ ok: true, origin });
  });

  it.each([
    ["", "Type your server's address."],
    ["http://diary.example.test", "Use https:// for a server outside your home network."],
    ["ftp://diary.example.test", "Use an address that starts with https://."],
    ["https://me:secret@diary.example.test", "Leave the user name and password out of the address."]
  ])("refuses %j", (input, message) => {
    expect(parseServerAddress(input)).toEqual({ ok: false, message });
  });
});

describe("checking a server before switching", () => {
  it("accepts a ready OpenBowl server and sends it no cookie", async () => {
    const fetchImpl = jest.fn(async () => Response.json({ status: "ready" }));

    await expect(checkServer("https://diary.example.test", fetchImpl)).resolves.toEqual({ ok: true });

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://diary.example.test/api/health/ready",
      expect.objectContaining({ credentials: "omit" })
    );
  });

  it.each([
    [() => Response.json({ error: { code: "DATABASE_UNAVAILABLE" } }, { status: 503 }), "The server answered, but its database is not ready. Try again later."],
    [() => new Response("<html></html>", { status: 200 }), "That address did not answer like an OpenBowl server."],
    [() => { throw new TypeError("Failed to fetch"); }, "Could not reach that address. Check it and your connection."]
  ])("refuses a server that is not ready %#", async (reply, message) => {
    const fetchImpl = jest.fn(async () => reply());
    await expect(checkServer("https://diary.example.test", fetchImpl)).resolves.toEqual({ ok: false, message });
  });
});

describe("switching servers in the native app", () => {
  it("forgets the old server's cookie, then stores the new address", async () => {
    onPlatform("android");

    await saveServerForNextStart("https://diary.example.test");

    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("biteiq_cookie");
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith("biteiq_session_data");
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(STORED_API_URL_KEY, "https://diary.example.test/api");
  });

  it("refuses on the web", async () => {
    onPlatform("web");
    await expect(saveServerForNextStart("https://diary.example.test")).rejects.toThrow();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
});
