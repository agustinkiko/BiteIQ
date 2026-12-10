import {
  createAccount,
  PASSWORD_TOO_SHORT,
  PRIVATE_SERVER,
  requestPasswordReset,
  resendVerification,
  resetPassword
} from "@/auth/accountActions";
import { useInviteStore } from "@/services/inviteLink";

jest.mock("expo-secure-store", () => ({
  getItem: jest.fn(() => null),
  setItem: jest.fn()
}));

jest.mock("expo-linking", () => ({
  createURL: jest.fn(() => "biteiq://")
}));

const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as typeof fetch;
});

afterEach(() => useInviteStore.getState().setToken(undefined));

const inviteToken = "k".repeat(40);

function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
  );
}

function sent(index = 0): { url: string; body: Record<string, unknown> } {
  const [url, init] = fetchMock.mock.calls[index] as [string | URL, RequestInit];
  return { url: String(url), body: JSON.parse(String(init.body)) as Record<string, unknown> };
}

const person = { name: "Jo Rivera", email: "jo@example.test", password: "a long enough password" };

describe("createAccount", () => {
  it("sends the name, address, password and the page to come back to", async () => {
    answer(200, { token: null, user: { id: "u1" } });

    await createAccount(person);

    expect(sent()).toEqual({
      url: "https://biteiq.test/api/auth/sign-up/email",
      body: { ...person, callbackURL: "https://biteiq.test/" }
    });
  });

  it("brings a pending kitchen invite back through the emailed link", async () => {
    useInviteStore.getState().setToken(inviteToken);
    answer(200, { token: null, user: { id: "u1" } });

    await createAccount(person);

    expect(sent().body.callbackURL).toBe(`https://biteiq.test/join/${inviteToken}`);
  });

  it("asks the person to check their email when the server sends no session", async () => {
    answer(200, { token: null, user: { id: "u1" } });
    await expect(createAccount(person)).resolves.toEqual({ kind: "check-email" });
  });

  it("goes straight in when the server signs the person in", async () => {
    answer(200, { token: "session-token", user: { id: "u1" } });
    await expect(createAccount(person)).resolves.toEqual({ kind: "signed-in" });
  });

  it.each([
    [403, { code: "SIGN_UP_DISABLED" }, PRIVATE_SERVER],
    [422, { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" }, "An account with this email already exists. Sign in instead."],
    [400, { code: "PASSWORD_TOO_SHORT" }, PASSWORD_TOO_SHORT],
    [429, {}, "Too many tries. Wait a minute and try again."]
  ])("explains a %s answer in plain words", async (status, body, message) => {
    answer(status, body);
    await expect(createAccount(person)).resolves.toEqual({ kind: "failed", message });
  });
});

describe("email links", () => {
  it("asks for a reset link that comes back to this server's reset step", async () => {
    answer(200, { status: true });

    await expect(requestPasswordReset("jo@example.test")).resolves.toEqual({ ok: true });

    expect(sent()).toEqual({
      url: "https://biteiq.test/api/auth/request-password-reset",
      body: { email: "jo@example.test", redirectTo: "https://biteiq.test/?reset=1" }
    });
  });

  it("sends the confirmation link again", async () => {
    answer(200, { status: true });

    await expect(resendVerification("jo@example.test")).resolves.toEqual({ ok: true });

    expect(sent()).toEqual({
      url: "https://biteiq.test/api/auth/send-verification-email",
      body: { email: "jo@example.test", callbackURL: "https://biteiq.test/" }
    });
  });

  it("keeps a pending kitchen invite in the link it sends again", async () => {
    useInviteStore.getState().setToken(inviteToken);
    answer(200, { status: true });

    await resendVerification("jo@example.test");

    expect(sent().body.callbackURL).toBe(`https://biteiq.test/join/${inviteToken}`);
  });

  it("saves a new password with the token from the link", async () => {
    answer(200, { status: true });

    await expect(resetPassword("link-token", "a new long password")).resolves.toEqual({ kind: "done" });

    expect(sent()).toEqual({
      url: "https://biteiq.test/api/auth/reset-password",
      body: { token: "link-token", newPassword: "a new long password" }
    });
  });

  it("tells the person when the reset link no longer works", async () => {
    answer(400, { code: "INVALID_TOKEN", message: "Invalid token" });
    await expect(resetPassword("old-token", "a new long password")).resolves.toEqual({ kind: "link-expired" });
  });
});
