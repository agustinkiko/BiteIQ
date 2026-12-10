import { createTransport } from "nodemailer";

import type { MailConfig } from "../config.js";

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

/**
 * Sends one message. It never rejects: a failure is reported through
 * `onError` with the error alone, because the message holds a sign-in link.
 */
export type Mailer = {
  send: (message: MailMessage) => Promise<void>;
};

export type MailFailure = { code: string };

export function createSmtpMailer(
  config: MailConfig,
  onError: (failure: MailFailure) => void,
): Mailer {
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    ...(config.auth
      ? { auth: { user: config.auth.user, pass: config.auth.password } }
      : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    // Nodemailer would otherwise print message headers and the body.
    logger: false,
    debug: false,
  });

  return {
    send: async (message) => {
      try {
        await transport.sendMail({ from: config.from, ...message });
      } catch (error: unknown) {
        onError({ code: mailErrorCode(error) });
      }
    },
  };
}

function mailErrorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return "EMAIL_SEND_FAILED";
}
