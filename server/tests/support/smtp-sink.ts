// A local SMTP server that keeps every message instead of delivering it.
// Tests and the local browser run use it, so no real email is ever sent.
// Run alone: npx tsx tests/support/smtp-sink.ts <port> <file.jsonl>
import { appendFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { pathToFileURL } from "node:url";

export type SunkMessage = {
  from: string;
  to: string[];
  /** The user name from AUTH PLAIN, if the client signed in. */
  authUser?: string;
  subject: string;
  /** The plain text part, decoded. */
  text: string;
  raw: string;
};

export type SmtpSink = {
  port: number;
  messages: SunkMessage[];
  waitForMessage: (to: string, after?: number) => Promise<SunkMessage>;
  close: () => Promise<void>;
};

export async function startSmtpSink(
  port = 0,
  onMessage?: (message: SunkMessage) => void,
): Promise<SmtpSink> {
  const messages: SunkMessage[] = [];
  const server = createServer((socket) => {
    handleSession(socket, (message) => {
      messages.push(message);
      onMessage?.(message);
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("SMTP sink did not bind");

  return {
    port: address.port,
    messages,
    waitForMessage: (to, after = 0) => waitFor(messages, to, after),
    close: () => closeServer(server),
  };
}

/** The first http(s) link in a message's text. */
export function firstLink(message: SunkMessage): string {
  const match = /https?:\/\/\S+/.exec(message.text);
  if (!match) throw new Error("The message holds no link");
  return match[0];
}

function handleSession(socket: Socket, deliver: (message: SunkMessage) => void): void {
  let buffer = "";
  let inData = false;
  let dataLines: string[] = [];
  let from = "";
  let to: string[] = [];
  let authUser: string | undefined;

  const reply = (line: string) => socket.write(`${line}\r\n`);
  reply("220 localhost OpenBowl test sink");

  socket.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let index = buffer.indexOf("\r\n");
    while (index !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      index = buffer.indexOf("\r\n");

      if (inData) {
        if (line === ".") {
          inData = false;
          deliver(parseMessage(from, to, authUser, dataLines.join("\r\n")));
          dataLines = [];
          reply("250 Kept");
        } else {
          dataLines.push(line.startsWith("..") ? line.slice(1) : line);
        }
        continue;
      }

      const command = line.slice(0, 4).toUpperCase();
      if (command === "EHLO") {
        reply("250-localhost");
        reply("250-AUTH PLAIN");
        reply("250 8BITMIME");
      } else if (command === "HELO") {
        reply("250 localhost");
      } else if (command === "AUTH") {
        const encoded = line.split(" ")[2] ?? "";
        authUser = Buffer.from(encoded, "base64").toString("utf8").split("\u0000")[1];
        reply("235 Accepted");
      } else if (command === "MAIL") {
        from = address(line);
        to = [];
        reply("250 OK");
      } else if (command === "RCPT") {
        to.push(address(line));
        reply("250 OK");
      } else if (command === "DATA") {
        inData = true;
        reply("354 End with a dot");
      } else if (command === "QUIT") {
        reply("221 Bye");
        socket.end();
      } else {
        reply("250 OK");
      }
    }
  });
  socket.on("error", () => undefined);
}

function address(line: string): string {
  return /<([^>]*)>/.exec(line)?.[1] ?? "";
}

function parseMessage(from: string, to: string[], authUser: string | undefined, raw: string): SunkMessage {
  const [head = "", ...rest] = raw.split("\r\n\r\n");
  const headers = unfold(head);
  const body = rest.join("\r\n\r\n");
  const contentType = header(headers, "content-type");
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];

  let text = "";
  if (boundary) {
    for (const part of body.split(`--${boundary}`)) {
      const [partHead = "", ...partBody] = part.replace(/^\r\n/, "").split("\r\n\r\n");
      const partHeaders = unfold(partHead);
      if (header(partHeaders, "content-type").toLowerCase().startsWith("text/plain")) {
        text = decode(partBody.join("\r\n\r\n"), header(partHeaders, "content-transfer-encoding"));
        break;
      }
    }
  } else {
    text = decode(body, header(headers, "content-transfer-encoding"));
  }

  return {
    from,
    to,
    ...(authUser ? { authUser } : {}),
    subject: header(headers, "subject"),
    text,
    raw,
  };
}

function unfold(head: string): string[] {
  return head.replace(/\r\n[ \t]+/g, " ").split("\r\n");
}

function header(headers: string[], name: string): string {
  const prefix = `${name.toLowerCase()}:`;
  const line = headers.find((value) => value.toLowerCase().startsWith(prefix));
  return line ? line.slice(prefix.length).trim() : "";
}

function decode(body: string, encoding: string): string {
  const kind = encoding.toLowerCase();
  if (kind === "base64") return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
  if (kind === "quoted-printable") {
    const bytes = body
      .replace(/=\r\n/g, "")
      .replace(/=([0-9A-F]{2})/gi, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
    return Buffer.from(bytes, "latin1").toString("utf8");
  }
  return body;
}

async function waitFor(messages: SunkMessage[], to: string, after: number): Promise<SunkMessage> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const found = messages.slice(after).find((message) => message.to.includes(to));
    if (found) return found;
    if (Date.now() > deadline) throw new Error(`No message for ${to} arrived`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  const [port = "2525", file] = process.argv.slice(2);
  if (!file) throw new Error("Usage: smtp-sink.ts <port> <file.jsonl>");
  const sink = await startSmtpSink(Number(port), (message) => {
    appendFileSync(file, `${JSON.stringify({ from: message.from, to: message.to, subject: message.subject, text: message.text })}\n`);
  });
  process.stdout.write(`smtp sink listening on 127.0.0.1:${sink.port}\n`);
}
