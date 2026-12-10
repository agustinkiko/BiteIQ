import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";

import type { BiteIqDatabase } from "../../db/client.js";
import type { NutritionProviderRegistry } from "../../providers/nutrition/types.js";
import { createDiaryRepository } from "../diary/repository.js";
import { createFoodRepository } from "../foods/repository.js";
import { createFoodSearch } from "../foods/search.js";
import { createGoalsRepository } from "../goals/repository.js";
import { createWeightRepository } from "../weight/repository.js";
import { assistantUrls } from "./oauth.js";
import { createAssistantsRepository } from "./repository.js";
import { callTool, toolListing, TOOLS, type ToolContext } from "./tools.js";

/** Newest first. `initialize` answers with the client's version when it is here. */
export const MCP_PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

const SERVER_INSTRUCTIONS = [
  "OpenBowl is the person's calorie and nutrition diary.",
  "Dates are the person's local dates (YYYY-MM-DD). Meals are breakfast, lunch, dinner and snack.",
  "To log a food: search_foods, then log_food with the food_id and the grams eaten.",
  "Use quick_add only when no food fits. Every change you make is shown to the person, who can undo it.",
].join(" ");

type JsonRpcId = string | number;
type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId | null; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId | null; error: { code: number; message: string } };

export interface McpRoutesOptions {
  db: BiteIqDatabase;
  appUrl: string;
  providers: NutritionProviderRegistry;
}

/**
 * The MCP endpoint, Streamable HTTP transport without sessions: each POST
 * carries one JSON-RPC message (or a batch) and gets a JSON answer.
 */
export const mcpRoutes: FastifyPluginAsync<McpRoutesOptions> = async (app, options) => {
  const urls = assistantUrls(options.appUrl);
  const assistants = createAssistantsRepository(options.db);
  const diary = createDiaryRepository(options.db);
  const foods = createFoodRepository(options.db);
  const searchFoods = createFoodSearch(foods, options.providers);
  const goals = createGoalsRepository(options.db);
  const weight = createWeightRepository(options.db);

  app.post("/api/mcp", async (request, reply) => {
    const token = bearerToken(request.headers.authorization);
    const connection = token ? await assistants.authenticate(token) : null;
    if (!connection) return unauthorized(reply, token !== null);

    const version = request.headers["mcp-protocol-version"];
    if (typeof version === "string" && !isSupportedVersion(version)) {
      return reply.status(400).send(rpcError(null, -32600, `Unsupported MCP-Protocol-Version: ${version}.`));
    }

    const context: ToolContext = {
      connection,
      db: options.db,
      diary,
      foods,
      goals,
      weight,
      assistants,
      searchFoods,
      log: request.log,
      now: () => new Date(),
    };
    const body: unknown = request.body;
    const messages = Array.isArray(body) ? body : [body];
    const responses: JsonRpcResponse[] = [];
    for (const message of messages) {
      const response = await handleMessage(message, context, request);
      if (response) responses.push(response);
    }
    if (responses.length === 0) return reply.status(202).send();
    return reply
      .status(200)
      .header("content-type", "application/json")
      .send(Array.isArray(body) ? responses : responses[0]);
  });

  // No server-to-client stream and no sessions to end.
  const notAllowed = async (_request: FastifyRequest, reply: FastifyReply) =>
    reply.status(405).header("allow", "POST").send();
  app.get("/api/mcp", notAllowed);
  app.delete("/api/mcp", notAllowed);

  function unauthorized(reply: FastifyReply, hadToken: boolean) {
    const challenge = [
      `Bearer resource_metadata="${urls.protectedResourceMetadata}"`,
      ...(hadToken ? ['error="invalid_token"'] : []),
    ].join(", ");
    return reply
      .status(401)
      .header("www-authenticate", challenge)
      .send({
        error: hadToken ? "invalid_token" : "unauthorized",
        error_description: hadToken
          ? "The access token is expired, revoked or unknown."
          : "Sign in to OpenBowl through your assistant's connector settings.",
      });
  }
};

async function handleMessage(
  message: unknown,
  context: ToolContext,
  request: FastifyRequest,
): Promise<JsonRpcResponse | null> {
  if (!isRecord(message) || message.jsonrpc !== "2.0") {
    return rpcError(null, -32600, "Not a JSON-RPC 2.0 message.");
  }
  const id = message.id;
  if (typeof message.method !== "string") return null;
  if (id === undefined) return null;
  if (typeof id !== "string" && typeof id !== "number") {
    return rpcError(null, -32600, "The id must be a string or a number.");
  }
  const params = isRecord(message.params) ? message.params : {};

  switch (message.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return rpcResult(id, {
        protocolVersion: isSupportedVersion(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "openbowl", title: "OpenBowl", version: "1.0.0" },
        instructions: SERVER_INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, {
        tools: toolListing(await context.assistants.effectiveScopes(context.connection)),
      });
    case "tools/call": {
      const definition = TOOLS.find((tool) => tool.name === params.name);
      if (!definition) return rpcError(id, -32602, `Unknown tool: ${String(params.name)}.`);
      try {
        const outcome = await callTool(context, definition, params.arguments);
        return rpcResult(
          id,
          outcome.ok
            ? {
                content: [{ type: "text", text: JSON.stringify(outcome.result) }],
                structuredContent: outcome.result,
                isError: false,
              }
            : { content: [{ type: "text", text: outcome.message }], isError: true },
        );
      } catch (error) {
        request.log.error({ err: error, tool: definition.name }, "assistant tool failed");
        return rpcError(id, -32603, "OpenBowl could not finish this. Try again.");
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${message.method}.`);
  }
}

function isSupportedVersion(version: string): boolean {
  return (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(version);
}

function bearerToken(header: string | undefined): string | null {
  const match = /^Bearer\s+(\S+)$/iu.exec(header ?? "");
  return match?.[1] ?? null;
}

function rpcResult(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: JsonRpcId | null, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
