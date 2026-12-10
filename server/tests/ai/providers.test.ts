import { describe, expect, it } from "vitest";

import { mealPhotoRequest, mealReadingSchema, parseModelJson, ModelOutputError } from "../../src/modules/ai/prompt.js";
import {
  AiProviderError,
  callModel,
  providerRequest,
  providerText,
  type AiConnection,
} from "../../src/modules/ai/providers.js";

const image = "/9j/AAAA";
const request = mealPhotoRequest({ mealType: "lunch", words: "with garlic rice", usualPortions: [] }, image);

const openRouter: AiConnection = {
  api: "openai_compatible",
  baseUrl: "https://openrouter.ai/api/v1/",
  model: "google/gemini-2.5-flash",
  apiKey: "sk-or-test-key",
};
const ollama: AiConnection = {
  api: "openai_compatible",
  baseUrl: "http://ollama.local:11434/v1",
  model: "llava",
  apiKey: null,
};
const anthropic: AiConnection = {
  api: "anthropic",
  baseUrl: "https://api.anthropic.com",
  model: "claude-test-model",
  apiKey: "sk-ant-test-key",
};

describe("OpenAI-compatible adapter", () => {
  it("sends the system prompt, the text and the photo as an image_url part", () => {
    const http = providerRequest(openRouter, request);

    expect(http.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(http.headers).toEqual({
      "content-type": "application/json",
      authorization: "Bearer sk-or-test-key",
      "x-title": "OpenBowl",
    });
    expect(http.body).toEqual({
      model: "google/gemini-2.5-flash",
      max_tokens: 1200,
      temperature: 0,
      messages: [
        { role: "system", content: request.system },
        {
          role: "user",
          content: [
            { type: "text", text: request.text },
            { type: "image_url", image_url: { url: `data:image/jpeg;base64,${image}` } },
          ],
        },
      ],
    });
  });

  it("sends no Authorization header to a server model with no key", () => {
    const http = providerRequest(ollama, request);

    expect(http.url).toBe("http://ollama.local:11434/v1/chat/completions");
    expect(http.headers).not.toHaveProperty("authorization");
  });

  it("reads the answer from a string or from a list of text parts", () => {
    expect(providerText(openRouter, { choices: [{ message: { content: "{\"items\":[]}" } }] })).toBe('{"items":[]}');
    expect(
      providerText(openRouter, {
        choices: [{ message: { content: [{ type: "text", text: "{\"items\"" }, { type: "text", text: ":[]}" }] } }],
      }),
    ).toBe('{"items":[]}');
  });

  it.each([
    [{}],
    [{ choices: [] }],
    [{ choices: [{ message: { content: "" } }] }],
    [{ choices: [{ message: { content: null } }] }],
    [null],
  ])("treats %j as a bad response", (payload) => {
    expect(() => providerText(openRouter, payload)).toThrow(AiProviderError);
  });
});

describe("Anthropic Messages adapter", () => {
  it("sends the key, the API version, the system prompt and the photo as a base64 image block", () => {
    const http = providerRequest(anthropic, request);

    expect(http.url).toBe("https://api.anthropic.com/v1/messages");
    expect(http.headers).toEqual({
      "content-type": "application/json",
      "x-api-key": "sk-ant-test-key",
      "anthropic-version": "2023-06-01",
    });
    expect(http.body).toEqual({
      model: "claude-test-model",
      max_tokens: 1200,
      temperature: 0,
      system: request.system,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
            { type: "text", text: request.text },
          ],
        },
      ],
    });
  });

  it("joins the text blocks of the answer and skips other blocks", () => {
    expect(
      providerText(anthropic, {
        content: [
          { type: "thinking", thinking: "..." },
          { type: "text", text: "{\"items\":" },
          { type: "text", text: "[]}" },
        ],
      }),
    ).toBe('{"items":[]}');
  });

  it.each([[{}], [{ content: [] }], [{ content: [{ type: "tool_use" }] }], ["text"]])(
    "treats %j as a bad response",
    (payload) => {
      expect(() => providerText(anthropic, payload)).toThrow(AiProviderError);
    },
  );
});

describe("calling a provider", () => {
  function fakeFetch(answer: () => Promise<Response>) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return answer();
    }) as unknown as typeof fetch;
    return { fetchImpl, calls };
  }

  it("posts JSON and refuses redirects", async () => {
    const { fetchImpl, calls } = fakeFetch(async () =>
      Response.json({ choices: [{ message: { content: "ok" } }] }),
    );

    await expect(callModel(openRouter, request, { fetch: fetchImpl, timeoutMs: 1000 })).resolves.toBe("ok");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.redirect).toBe("error");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(providerRequest(openRouter, request).body);
  });

  it.each([
    [401, "rejected_key"],
    [403, "rejected_key"],
    [402, "rate_limited"],
    [429, "rate_limited"],
    [404, "not_found"],
    [400, "rejected_request"],
    [500, "provider_error"],
    [503, "provider_error"],
  ])("turns HTTP %i into %s", async (status, failure) => {
    const { fetchImpl } = fakeFetch(async () => new Response("{}", { status }));
    await expect(callModel(anthropic, request, { fetch: fetchImpl, timeoutMs: 1000 })).rejects.toMatchObject({
      failure,
      status,
    });
  });

  it("gives up after the timeout", async () => {
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as unknown as typeof fetch;

    await expect(callModel(openRouter, request, { fetch: fetchImpl, timeoutMs: 20 })).rejects.toMatchObject({
      failure: "timeout",
      message: "Your AI model took too long to answer.",
    });
  });

  it("reports a network failure as unreachable", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(callModel(ollama, request, { fetch: fetchImpl, timeoutMs: 1000 })).rejects.toMatchObject({
      failure: "unreachable",
    });
  });

  it("reports an answer that is not JSON as a bad response", async () => {
    const { fetchImpl } = fakeFetch(async () => new Response("<html>gateway</html>", { status: 200 }));
    await expect(callModel(openRouter, request, { fetch: fetchImpl, timeoutMs: 1000 })).rejects.toMatchObject({
      failure: "bad_response",
    });
  });

  it("never puts the API key in the error message", async () => {
    const { fetchImpl } = fakeFetch(async () => new Response("{}", { status: 401 }));
    const error = await callModel(openRouter, request, { fetch: fetchImpl, timeoutMs: 1000 }).catch((caught: unknown) => caught);
    expect(String((error as Error).message)).not.toContain("sk-or-test-key");
  });
});

describe("reading the model's JSON", () => {
  const plate = {
    items: [{ name: "Rice", search: "white rice", grams: 180, low_grams: 150, high_grams: 220, confidence: 0.8 }],
    confidence: 0.8,
    unsure_reason: null,
    cooking_fat: "likely",
  };

  it("finds the object inside a code fence or after a sentence", () => {
    expect(parseModelJson("```json\n" + JSON.stringify(plate) + "\n```", mealReadingSchema).items[0]?.grams).toBe(180);
    expect(parseModelJson(`Here you go: ${JSON.stringify(plate)} Enjoy!`, mealReadingSchema).items).toHaveLength(1);
  });

  it("accepts numbers written as text and keeps confidence between 0 and 1", () => {
    const parsed = parseModelJson(
      JSON.stringify({ items: [{ name: "Rice", grams: "180", confidence: 1.7 }], confidence: -2 }),
      mealReadingSchema,
    );
    expect(parsed.items[0]).toMatchObject({ grams: 180, confidence: 1 });
    expect(parsed.confidence).toBe(0);
  });

  it("treats an unknown cooking fat answer as unknown", () => {
    expect(parseModelJson(JSON.stringify({ ...plate, cooking_fat: "maybe" }), mealReadingSchema).cooking_fat).toBe("unknown");
  });

  it.each([
    ["no JSON", "I see a plate of food."],
    ["cut-off JSON", '{"items":[{"name":"Rice"'],
    ["items not a list", '{"items":"rice"}'],
    ["negative grams", '{"items":[{"name":"Rice","grams":-5}]}'],
    ["absurd grams", '{"items":[{"name":"Rice","grams":90000}]}'],
    ["no name", '{"items":[{"grams":100}]}'],
    ["grams as words", '{"items":[{"name":"Rice","grams":"a cup"}]}'],
  ])("rejects %s", (_label, raw) => {
    expect(() => parseModelJson(raw, mealReadingSchema)).toThrow(ModelOutputError);
  });
});
