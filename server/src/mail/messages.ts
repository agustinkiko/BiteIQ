import type { MailMessage } from "./mailer.js";

/** Hours a verification link works. F1.3 promises 24. */
export const VERIFICATION_LINK_HOURS = 24;
/** Hours a password reset link works. */
export const RESET_LINK_HOURS = 1;

// The person's name is left out on purpose: anyone can sign up with someone
// else's address, and a name they chose would land in that inbox.

export function verificationMessage(to: string, url: string): MailMessage {
  return {
    to,
    subject: "Confirm your email for OpenBowl",
    text: [
      "Tap this link to confirm your email and finish creating your OpenBowl account:",
      "",
      url,
      "",
      `The link works for ${VERIFICATION_LINK_HOURS} hours.`,
      "If you did not create an OpenBowl account, ignore this email.",
    ].join("\n"),
    html: page(
      "Confirm your email",
      "Tap the button to confirm your email and finish creating your OpenBowl account.",
      url,
      "Confirm my email",
      `The link works for ${VERIFICATION_LINK_HOURS} hours. If you did not create an OpenBowl account, ignore this email.`,
    ),
  };
}

export function passwordResetMessage(to: string, url: string): MailMessage {
  return {
    to,
    subject: "Reset your OpenBowl password",
    text: [
      "Tap this link to choose a new OpenBowl password:",
      "",
      url,
      "",
      `The link works for ${RESET_LINK_HOURS} hour.`,
      "If you did not ask for this, ignore this email. Your password stays the same.",
    ].join("\n"),
    html: page(
      "Reset your password",
      "Tap the button to choose a new OpenBowl password.",
      url,
      "Choose a new password",
      `The link works for ${RESET_LINK_HOURS} hour. If you did not ask for this, ignore this email. Your password stays the same.`,
    ),
  };
}

function page(title: string, lead: string, url: string, action: string, note: string): string {
  const href = escapeHtml(url);
  return `<!doctype html>
<html><body style="margin:0;padding:24px;background:#faf3ea;font-family:Helvetica,Arial,sans-serif;color:#2b1d14">
<div style="max-width:480px;margin:0 auto;background:#fffdf9;border-radius:16px;padding:28px">
<h1 style="margin:0 0 12px;font-size:22px">${escapeHtml(title)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.5">${escapeHtml(lead)}</p>
<p style="margin:0 0 20px"><a href="${href}" style="display:inline-block;padding:14px 22px;border-radius:999px;background:#c4532f;background-image:linear-gradient(135deg,#b8442a,#e2834a);color:#ffffff;font-weight:bold;text-decoration:none">${escapeHtml(action)}</a></p>
<p style="margin:0 0 8px;font-size:13px;color:#6f5d50">${escapeHtml(note)}</p>
<p style="margin:0;font-size:12px;color:#6f5d50;word-break:break-all">${href}</p>
</div></body></html>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
