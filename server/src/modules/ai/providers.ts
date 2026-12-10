import type { ModelRequest } from "./prompt.js";

/**
 * How the server reaches a model. Two wire formats cover every provider:
 * OpenAI-style chat completions (OpenRouter, OpenAI, Ollama, LM Studio and
 * other compatible servers) and Anthropic's Messages API.
 */
export type AiConnection =
  | {
      api: "openai_compatible";
      baseUrl: string;
      model: string;
      apiKey: string | null;
    }
  | {
      api: "anthropic";
      baseUrl: string;
      model: string;
      apiKey: string;
    };

export type AiFailure =
  | "timeout"
  | "unreachable"
  | "rejected_key"
  | "rate_limited"
  | "rejected_request"
  | "not_found"
  | "provider_error"
  | "bad_response";

export class AiProviderError extends Error {
  public constructor(
    public readonly failure: AiFailure,
    public readonly status: number | null = null,
  ) {
    super(failureMessage(failure));
    this.name = "AiProviderError";
  }
}

export function failureMessage(failure: AiFailure): string {
  switch (failure) {
    case "timeout":
      return "Your AI model took too long to answer.";
    case "unreachable":
      return "The server could not reach your AI model.";
    case "rejected_key":
      return "Your AI provider did not accept the API key.";
    case "rate_limited":
      return "Your AI provider says you are sending too many requests, or your credit ran out.";
    case "rejected_request":
      return "Your AI model did not accept the photo. Check that the model reads images.";
    case "not_found":
      return "Your AI provider did not find that model or address. Check the model name and base URL.";
    case "provider_error":
      return "Your AI provider had an error.";
    case "bad_response":
      return "The AI model's answer could not be read.";
  }
}

export interface ProviderHttpRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

const MAX_OUTPUT_TOKENS = 1200;
const ANTHROPIC_VERSION = "2023-06-01";

/** The exact request a provider receives. Kept pure so tests can check it. */
export function providerRequest(connection: AiConnection, request: ModelRequest): ProviderHttpRequest {
  const base = connection.baseUrl.replace(/\/+$/u, "");
  if (connection.api === "anthropic") {
    const content: Record<string, unknown>[] = [];
    if (request.imageJpegBase64) {
      content.push({
        type: "image",
        source: { type: "base64", media_type: "image/jpeg", data: request.imageJpegBase64 },
      });
    }
    content.push({ type: "text", text: request.text });
    return {
      url: `${base}/v1/messages`,
      headers: {
        "content-type": "application/json",
        "x-api-key": connection.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: {
        model: connection.model,
        max_tokens: MAX_OUTPUT_TOKENS,
        temperature: 0,
        system: request.system,
        messages: [{ role: "user", content }],
      },
    };
  }

  const content: Record<string, unknown>[] = [{ type: "text", text: request.text }];
  if (request.imageJpegBase64) {
    content.push({
      type: "image_url",
      image_url: { url: `data:image/jpeg;base64,${request.imageJpegBase64}` },
    });
  }
  return {
    url: `${base}/chat/completions`,
    headers: {
      "content-type": "application/json",
      ...(connection.apiKey ? { authorization: `Bearer ${connection.apiKey}` } : {}),
      // OpenRouter shows these in its dashboard. Other servers ignore them.
      "x-title": "OpenBowl",
    },
    body: {
      model: connection.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      temperature: 0,
      messages: [
        { role: "system", content: request.system },
        { role: "user", content },
      ],
    },
  };
}

/** The model's text from a provider's JSON answer. */
export function providerText(connection: AiConnection, payload: unknown): string {
  if (connection.api === "anthropic") {
    const blocks = recordValue(payload)?.content;
    if (!Array.isArray(blocks)) throw new AiProviderError("bad_response");
    const text = blocks
      .map((block) => recordValue(block))
      .filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block?.text as string)
      .join("");
    if (!text) throw new AiProviderError("bad_response");
    return text;
  }

  const choices = recordValue(payload)?.choices;
  const message = Array.isArray(choices) ? recordValue(recordValue(choices[0])?.message) : undefined;
  const content = message?.content;
  if (typeof content === "string" && content.length > 0) return content;
  // Some compatible servers return content as a list of parts.
  if (Array.isArray(content)) {
    const text = content
      .map((part) => recordValue(part))
      .filter((part) => typeof part?.text === "string")
      .map((part) => part?.text as string)
      .join("");
    if (text) return text;
  }
  throw new AiProviderError("bad_response");
}

export interface CallOptions {
  fetch: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
}

const MAX_RESPONSE_BYTES = 256 * 1024;

export async function callModel(
  connection: AiConnection,
  request: ModelRequest,
  options: CallOptions,
): Promise<string> {
  const http = providerRequest(connection, request);
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await options.fetch(http.url, {
      method: "POST",
      headers: http.headers,
      body: JSON.stringify(http.body),
      signal,
      // A base URL that redirects elsewhere is refused, not followed.
      redirect: "error",
    });
  } catch {
    throw new AiProviderError(timeout.aborted ? "timeout" : "unreachable");
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new AiProviderError(statusFailure(response.status), response.status);
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new AiProviderError(timeout.aborted ? "timeout" : "unreachable");
  }
  if (text.length > MAX_RESPONSE_BYTES) throw new AiProviderError("bad_response");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new AiProviderError("bad_response");
  }
  return providerText(connection, payload);
}

function statusFailure(status: number): AiFailure {
  if (status === 401 || status === 403) return "rejected_key";
  if (status === 402 || status === 429) return "rate_limited";
  if (status === 404) return "not_found";
  if (status >= 400 && status < 500) return "rejected_request";
  return "provider_error";
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
