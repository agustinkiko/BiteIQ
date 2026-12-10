/**
 * A stand-in for an AI provider and for Open Food Facts, for tests and local
 * browser runs. It never calls a real service and needs no key.
 *
 * - POST /v1/chat/completions answers like an OpenAI-compatible server.
 * - POST /v1/messages answers like the Anthropic Messages API.
 * - GET /off/api/v2/product/<code>.json answers like Open Food Facts.
 * - GET /__requests lists what the provider routes received.
 *
 * The meal it "sees" is always chicken, rice and broccoli. Words in the
 * person's text change the answer: "unsure" gives a low-confidence reading,
 * "broken" gives text that is not JSON, "slow" waits before answering.
 *
 * Run it alone with: npx tsx tests/support/fakeAiServer.ts <port>
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { pathToFileURL } from "node:url";

export const FAKE_PLATE = {
  items: [
    { name: "Chicken thigh, grilled", search: "chicken", grams: 150, low_grams: 120, high_grams: 180, confidence: 0.85 },
    { name: "White rice, cooked", search: "white rice", grams: 180, low_grams: 150, high_grams: 220, confidence: 0.8 },
    { name: "Broccoli, steamed", search: "broccoli", grams: 90, low_grams: 70, high_grams: 110, confidence: 0.9 },
  ],
  confidence: 0.82,
  unsure_reason: null,
  cooking_fat: "likely",
};

export const FAKE_UNSURE = {
  items: [],
  confidence: 0.2,
  unsure_reason: "The photo is dark and the food is mixed together. I'd rather ask than guess.",
  cooking_fat: "unknown",
};

export const FAKE_LABEL = {
  readable: true,
  name: "Oat drink, barista",
  brand: "Store brand",
  per: "100ml",
  calories: 59,
  protein: 1,
  carbohydrate: 6.6,
  fat: 3,
  saturated_fat: 0.3,
  sugar: 4,
  fiber: null,
  sodium_mg: 40,
  serving: { name: "1 glass", amount: 250 },
};

const WORD_FOODS: Record<string, (typeof FAKE_PLATE.items)[number]> = {
  chicken: FAKE_PLATE.items[0]!,
  rice: FAKE_PLATE.items[1]!,
  broccoli: FAKE_PLATE.items[2]!,
};

export const FAKE_BARCODE = "7394376616228";

export interface RecordedRequest {
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

export interface FakeAiServer {
  url: string;
  requests: RecordedRequest[];
  close(): Promise<void>;
}

export interface FakeAiOptions {
  port?: number;
  /** When set, provider routes answer 401 to any other key. */
  apiKey?: string;
  slowMs?: number;
}

export async function startFakeAiServer(options: FakeAiOptions = {}): Promise<FakeAiServer> {
  const requests: RecordedRequest[] = [];
  const offProduct = readFileSync(new URL("../fixtures/off-oat-drink.json", import.meta.url), "utf8");

  const server: Server = createServer(async (request, response) => {
    const path = (request.url ?? "/").split("?", 1)[0] ?? "/";
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(typeof body === "string" ? body : JSON.stringify(body));
    };

    if (request.method === "GET" && path === "/__requests") return send(200, requests);
    if (request.method === "GET" && path.startsWith("/off/api/v2/product/")) {
      const code = path.slice("/off/api/v2/product/".length).replace(/\.json$/u, "");
      return code === FAKE_BARCODE
        ? send(200, offProduct)
        : send(404, { code, status: 0, status_verbose: "product not found" });
    }

    const anthropic = path.endsWith("/v1/messages");
    const openai = path.endsWith("/chat/completions");
    if (request.method !== "POST" || (!anthropic && !openai)) return send(404, { error: "not found" });

    const body = JSON.parse(await readBody(request)) as Record<string, unknown>;
    requests.push({ path, headers: request.headers, body });

    const key = anthropic
      ? request.headers["x-api-key"]
      : request.headers.authorization?.replace(/^Bearer /u, "");
    if (options.apiKey && key !== options.apiKey) return send(401, { error: { message: "bad key" } });

    const text = userText(body);
    if (/slow/u.test(text)) await new Promise((done) => setTimeout(done, options.slowMs ?? 3000));
    const answer = /broken/u.test(text)
      ? "Sure! Here is what I see: {items: [chicken"
      : JSON.stringify(reply(body));

    return send(
      200,
      anthropic
        ? { id: "msg_fake", type: "message", role: "assistant", content: [{ type: "text", text: answer }] }
        : { id: "chatcmpl-fake", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: answer } }] },
    );
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : options.port;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

type Message = { role?: string; content?: unknown };
type Part = { type?: string; text?: string };

/** The text parts of the user message. The image is left out. */
export function userText(body: Record<string, unknown>): string {
  const messages = (body.messages ?? []) as Message[];
  return messages
    .filter((message) => message.role === "user")
    .flatMap((message) =>
      Array.isArray(message.content) ? (message.content as Part[]) : [{ type: "text", text: String(message.content) }],
    )
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
}

function systemText(body: Record<string, unknown>): string {
  if (typeof body.system === "string") return body.system;
  const messages = (body.messages ?? []) as Message[];
  return String(messages.find((message) => message.role === "system")?.content ?? "");
}

function reply(body: Record<string, unknown>) {
  const text = userText(body);
  if (/nutrition labels/u.test(systemText(body))) return FAKE_LABEL;
  if (/unsure/u.test(text)) return FAKE_UNSURE;
  const words = /Their words: (.*)$/mu.exec(text)?.[1]?.toLowerCase();
  if (words !== undefined) {
    const items = Object.entries(WORD_FOODS)
      .filter(([word]) => words.includes(word))
      .map(([, item]) => item);
    return items.length > 0 ? { ...FAKE_PLATE, items } : FAKE_UNSURE;
  }
  return FAKE_PLATE;
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  const port = Number(process.argv[2] ?? 4700);
  void startFakeAiServer({ port }).then((fake) => {
    process.stdout.write(`fake AI listening on ${fake.url}\n`);
  });
}
