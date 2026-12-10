import { createServer } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { loadConfig } from "../src/config.js";
import { createSmtpMailer } from "../src/mail/mailer.js";
import { passwordResetMessage, verificationMessage } from "../src/mail/messages.js";
import { firstLink, startSmtpSink, type SmtpSink } from "./support/smtp-sink.js";

const baseEnv = {
  NODE_ENV: "test",
  DATABASE_URL: "postgres://user:pass@127.0.0.1:5432/openbowl_test",
  AUTH_SECRET: "test-secret-that-is-long-enough-for-auth",
  APP_URL: "https://app.example.test",
  CLIENT_ORIGINS: "https://app.example.test",
};
const smtpEnv = {
  SMTP_HOST: "smtp.example.test",
  MAIL_FROM: "OpenBowl <no-reply@example.test>",
};

describe("sign-up setting", () => {
  it("is closed when nothing is set", () => {
    expect(loadConfig(baseEnv).signUp).toBe("closed");
  });

  it.each([["open", "open"], [" Open ", "open"], ["closed", "closed"]] as const)(
    "reads %j as %s",
    (value, mode) => {
      expect(loadConfig({ ...baseEnv, SIGN_UP: value }).signUp).toBe(mode);
    },
  );

  it.each(["invite", "yes"])("refuses %s", (value) => {
    expect(() => loadConfig({ ...baseEnv, SIGN_UP: value })).toThrow(
      "SIGN_UP must be closed or open",
    );
  });
});

describe("email settings", () => {
  it("leaves email off when no SMTP host is set", () => {
    expect(loadConfig(baseEnv).mail).toBeUndefined();
  });

  it("uses port 587 with STARTTLS by default", () => {
    expect(loadConfig({ ...baseEnv, ...smtpEnv }).mail).toEqual({
      host: "smtp.example.test",
      port: 587,
      secure: false,
      from: "OpenBowl <no-reply@example.test>",
    });
  });

  it("uses TLS from the start on port 465 and reads the sign-in", () => {
    expect(
      loadConfig({
        ...baseEnv,
        ...smtpEnv,
        SMTP_PORT: "465",
        SMTP_USER: "mailer",
        SMTP_PASSWORD: "mail-password",
      }).mail,
    ).toMatchObject({ port: 465, secure: true, auth: { user: "mailer", password: "mail-password" } });
  });

  it("lets SMTP_SECURE override the port's default", () => {
    expect(
      loadConfig({ ...baseEnv, ...smtpEnv, SMTP_PORT: "2465", SMTP_SECURE: "true" }).mail,
    ).toMatchObject({ port: 2465, secure: true });
  });

  it.each([
    [{ MAIL_FROM: "no-reply@example.test" }, "SMTP_HOST is required"],
    [{ SMTP_HOST: "smtp.example.test" }, "MAIL_FROM is required"],
    [{ ...smtpEnv, SMTP_USER: "mailer" }, "SMTP_USER and SMTP_PASSWORD must be set together"],
    [{ ...smtpEnv, SMTP_PORT: "ninety" }, "SMTP_PORT must be a port number"],
    [{ ...smtpEnv, SMTP_SECURE: "maybe" }, "SMTP_SECURE must be true or false"],
  ])("refuses a half-set mail server %#", (env, message) => {
    expect(() => loadConfig({ ...baseEnv, ...env })).toThrow(message);
  });
});

describe("SMTP mailer", () => {
  let sink: SmtpSink | undefined;

  afterEach(async () => {
    await sink?.close();
    sink = undefined;
  });

  it("delivers a verification email with a working link and signs in to the mail server", async () => {
    sink = await startSmtpSink();
    const onError = vi.fn();
    const mailer = createSmtpMailer(
      {
        host: "127.0.0.1",
        port: sink.port,
        secure: false,
        auth: { user: "mailer", password: "mail-password" },
        from: "OpenBowl <no-reply@example.test>",
      },
      onError,
    );
    const link = "https://app.example.test/api/auth/verify-email?token=abc.def-ghi_jkl&callbackURL=%2F";

    await mailer.send(verificationMessage("cook@example.test", link));

    const message = await sink.waitForMessage("cook@example.test");
    expect(onError).not.toHaveBeenCalled();
    expect(message).toMatchObject({
      from: "no-reply@example.test",
      to: ["cook@example.test"],
      authUser: "mailer",
      subject: "Confirm your email for OpenBowl",
    });
    expect(firstLink(message)).toBe(link);
    expect(message.text).toContain("The link works for 24 hours.");
  });

  it("delivers a reset email that says how long the link works", async () => {
    sink = await startSmtpSink();
    const mailer = createSmtpMailer(
      { host: "127.0.0.1", port: sink.port, secure: false, from: "no-reply@example.test" },
      vi.fn(),
    );
    const link = "https://app.example.test/api/auth/reset-password/tok3n?callbackURL=https%3A%2F%2Fapp.example.test%2F%3Freset%3D1";

    await mailer.send(passwordResetMessage("cook@example.test", link));

    const message = await sink.waitForMessage("cook@example.test");
    expect(message.subject).toBe("Reset your OpenBowl password");
    expect(firstLink(message)).toBe(link);
    expect(message.text).toContain("The link works for 1 hour.");
  });

  it("reports a mail server that cannot be reached without throwing or naming the link", async () => {
    const closedPort = await unusedPort();
    const onError = vi.fn();
    const mailer = createSmtpMailer(
      { host: "127.0.0.1", port: closedPort, secure: false, from: "no-reply@example.test" },
      onError,
    );

    await expect(
      mailer.send(verificationMessage("cook@example.test", "https://app.example.test/secret-link")),
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]?.[0]).toEqual({ code: expect.any(String) });
    expect(JSON.stringify(onError.mock.calls)).not.toContain("secret-link");
  });
});

describe("email wording", () => {
  it("escapes the link inside the HTML part", () => {
    const message = verificationMessage("cook@example.test", "https://app.example.test/?a=1&b=\"2\"");

    expect(message.html).toContain("https://app.example.test/?a=1&amp;b=&quot;2&quot;");
    expect(message.html).not.toContain("b=\"2\"");
  });
});

async function unusedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (!address || typeof address === "string") throw new Error("No port");
  return address.port;
}
