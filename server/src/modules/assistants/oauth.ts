import { createHash } from "node:crypto";

import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { requireUser } from "../../auth/guard.js";
import type { BiteIqDatabase } from "../../db/client.js";
import { ApiError, ErrorCode } from "../../errors.js";
import {
  createAssistantsRepository,
  hashSecret,
  newSecret,
  secretMatches,
  type IssuedTokens,
  type OAuthClient,
} from "./repository.js";
import {
  ASSISTANT_SCOPES,
  assistantScopeSchema,
  intersectScopes,
  parseScopeString,
  sortScopes,
} from "./scopes.js";

export interface AssistantUrls {
  issuer: string;
  resource: string;
  protectedResourceMetadata: string;
  approvePage: string;
}

/** Every public address comes from APP_URL, the site people and clients use. */
export function assistantUrls(appUrl: string): AssistantUrls {
  const base = appUrl.replace(/\/+$/u, "");
  return {
    issuer: base,
    resource: `${base}/api/mcp`,
    protectedResourceMetadata: `${base}/.well-known/oauth-protected-resource/api/mcp`,
    approvePage: `${base}/connect/approve`,
  };
}

/** The paths that must reach the API without an OpenBowl session. */
export function isPublicOAuthPath(path: string): boolean {
  return path.startsWith("/.well-known/oauth-")
    || path === "/api/oauth/register"
    || path === "/api/oauth/authorize"
    || path === "/api/oauth/token"
    || path === "/api/oauth/revoke";
}

const AUTH_METHODS = ["none", "client_secret_post", "client_secret_basic"] as const;

const registrationSchema = z.object({
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  client_name: z.string().max(200).optional(),
  token_endpoint_auth_method: z.enum(AUTH_METHODS).optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

const authorizeQuerySchema = z.object({
  response_type: z.string().optional(),
  client_id: z.string().optional(),
  redirect_uri: z.string().optional(),
  code_challenge: z.string().optional(),
  code_challenge_method: z.string().optional(),
  state: z.string().max(2000).optional(),
  scope: z.string().max(2000).optional(),
  resource: z.string().max(2000).optional(),
});

const tokenBodySchema = z.object({
  grant_type: z.string().optional(),
  code: z.string().max(200).optional(),
  redirect_uri: z.string().max(2000).optional(),
  code_verifier: z.string().optional(),
  client_id: z.string().max(200).optional(),
  client_secret: z.string().max(200).optional(),
  refresh_token: z.string().max(200).optional(),
  resource: z.string().max(2000).optional(),
  scope: z.string().max(2000).optional(),
  token: z.string().max(200).optional(),
  token_type_hint: z.string().optional(),
});

const requestParamsSchema = z.object({ id: z.string().uuid() });

const decisionSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("approve"),
    scopes: z.array(assistantScopeSchema).min(1),
  }).strict(),
  z.object({ decision: z.literal("deny") }).strict(),
]);

const PKCE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/u;
const PKCE_CHALLENGE = /^[A-Za-z0-9\-_]{43}$/u;

export interface OAuthRoutesOptions {
  db: BiteIqDatabase;
  appUrl: string;
}

export const oauthRoutes: FastifyPluginAsync<OAuthRoutesOptions> = async (
  app,
  options,
) => {
  const repository = createAssistantsRepository(options.db);
  const urls = assistantUrls(options.appUrl);

  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_request, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(String(body))));
    },
  );

  const protectedResource = () => ({
    resource: urls.resource,
    authorization_servers: [urls.issuer],
    scopes_supported: [...ASSISTANT_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "OpenBowl",
  });
  app.get("/.well-known/oauth-protected-resource", async () => protectedResource());
  app.get("/.well-known/oauth-protected-resource/api/mcp", async () => protectedResource());

  app.get("/.well-known/oauth-authorization-server", async () => ({
    issuer: urls.issuer,
    authorization_endpoint: `${urls.issuer}/api/oauth/authorize`,
    token_endpoint: `${urls.issuer}/api/oauth/token`,
    registration_endpoint: `${urls.issuer}/api/oauth/register`,
    revocation_endpoint: `${urls.issuer}/api/oauth/revoke`,
    scopes_supported: [...ASSISTANT_SCOPES],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: [...AUTH_METHODS],
    revocation_endpoint_auth_methods_supported: [...AUTH_METHODS],
    authorization_response_iss_parameter_supported: true,
  }));

  app.post("/api/oauth/register", async (request, reply) => {
    const parsed = registrationSchema.safeParse(request.body);
    if (!parsed.success) {
      return oauthError(reply, 400, "invalid_client_metadata", "The client metadata is not valid.");
    }
    const metadata = parsed.data;
    if (!metadata.redirect_uris.every(isAllowedRedirectUri)) {
      return oauthError(
        reply,
        400,
        "invalid_redirect_uri",
        "Redirect URIs must use https, or http on localhost, and have no fragment.",
      );
    }
    const grantTypes = metadata.grant_types ?? ["authorization_code", "refresh_token"];
    const responseTypes = metadata.response_types ?? ["code"];
    if (
      !grantTypes.every((grant) => grant === "authorization_code" || grant === "refresh_token")
      || !responseTypes.every((type) => type === "code")
    ) {
      return oauthError(
        reply,
        400,
        "invalid_client_metadata",
        "Only the authorization_code and refresh_token grants are supported.",
      );
    }

    const method = metadata.token_endpoint_auth_method ?? "none";
    const secret = method === "none" ? null : newSecret("obcs");
    const client = await repository.createClient({
      clientName: cleanClientName(metadata.client_name),
      redirectUris: metadata.redirect_uris,
      tokenEndpointAuthMethod: method,
      clientSecretHash: secret ? hashSecret(secret) : null,
    });
    void reply.header("cache-control", "no-store");
    return reply.status(201).send({
      client_id: client.id,
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      client_name: client.clientName,
      redirect_uris: client.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: method,
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    });
  });

  app.get("/api/oauth/authorize", async (request, reply) => {
    const query = authorizeQuerySchema.safeParse(request.query);
    const params = query.success ? query.data : {};
    const client = params.client_id && z.string().uuid().safeParse(params.client_id).success
      ? await repository.getClient(params.client_id)
      : null;
    if (!client) {
      return oauthError(reply, 400, "invalid_client", "Unknown client_id.");
    }
    const redirectUri = params.redirect_uri
      ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
      return oauthError(
        reply,
        400,
        "invalid_request",
        "redirect_uri does not match a registered redirect URI.",
      );
    }

    const fail = (error: string, description: string) =>
      reply.redirect(
        withParams(redirectUri, {
          error,
          error_description: description,
          state: params.state,
          iss: urls.issuer,
        }),
      );
    if (params.response_type !== "code") {
      return fail("unsupported_response_type", "Only response_type=code is supported.");
    }
    if (params.code_challenge_method !== "S256" || !params.code_challenge || !PKCE_CHALLENGE.test(params.code_challenge)) {
      return fail("invalid_request", "PKCE with code_challenge_method=S256 is required.");
    }
    if (params.resource !== undefined && !sameResource(params.resource, urls.resource)) {
      return fail("invalid_target", `The resource must be ${urls.resource}.`);
    }

    const asked = parseScopeString(params.scope);
    const authorization = await repository.createAuthorizationRequest({
      clientId: client.id,
      redirectUri,
      state: params.state ?? null,
      codeChallenge: params.code_challenge,
      requestedScopes: asked.length > 0 ? asked : [...ASSISTANT_SCOPES],
      resource: params.resource ?? null,
    });
    return reply.redirect(withParams(urls.approvePage, { request: authorization.id }));
  });

  app.get("/api/oauth/requests/:id", async (request) => {
    const user = await requireUser(request);
    const { id } = parseParams(request.params);
    const found = await repository.getAuthorizationRequest(id);
    if (!found) throw requestNotFound();
    if (found.request.status !== "pending" || found.request.expiresAt.getTime() <= Date.now()) {
      throw requestExpired();
    }
    return {
      request: {
        id: found.request.id,
        clientName: found.client.clientName,
        redirectHost: new URL(found.request.redirectUri).host,
        requestedScopes: sortScopes(found.request.requestedScopes),
        allowedScopes: await repository.allowedScopes(user.id),
        expiresAt: found.request.expiresAt.toISOString(),
      },
      signedInAs: user.email,
    };
  });

  app.post("/api/oauth/requests/:id/decision", async (request) => {
    const user = await requireUser(request);
    const { id } = parseParams(request.params);
    const parsed = decisionSchema.safeParse(request.body);
    const allowed = await repository.allowedScopes(user.id);
    if (
      !parsed.success
      || (parsed.data.decision === "approve" && intersectScopes(parsed.data.scopes, allowed).length === 0)
    ) {
      throw new ApiError(400, ErrorCode.INVALID_INPUT, "Pick at least one thing the assistant may do.");
    }
    const result = await repository.decide(
      id,
      user.id,
      parsed.data.decision === "approve"
        ? { approve: true, scopes: parsed.data.scopes }
        : { approve: false },
    );
    if (result.status === "gone") throw requestExpired();
    const back = result.request;
    return {
      redirectTo: result.status === "approved"
        ? withParams(back.redirectUri, { code: result.code, state: back.state, iss: urls.issuer })
        : withParams(back.redirectUri, {
            error: "access_denied",
            error_description: "The person denied access.",
            state: back.state,
            iss: urls.issuer,
          }),
    };
  });

  app.post("/api/oauth/token", async (request, reply) => {
    void reply.header("cache-control", "no-store").header("pragma", "no-cache");
    const parsed = tokenBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return oauthError(reply, 400, "invalid_request", "The token request is not valid.");
    }
    const body = parsed.data;
    const client = await authenticateClient(request, body);
    if (!client) {
      return oauthError(reply, 401, "invalid_client", "Client authentication failed.");
    }

    let result: { tokens: IssuedTokens } | { error: string };
    if (body.grant_type === "authorization_code") {
      const { code, code_verifier: verifier } = body;
      if (!code || !verifier || !PKCE_VERIFIER.test(verifier)) {
        return oauthError(reply, 400, "invalid_request", "code and a valid code_verifier are required.");
      }
      result = await repository.exchangeCode(code, (stored) => {
        if (stored.clientId !== client.id) return "The code was issued to another client.";
        if (body.redirect_uri !== stored.redirectUri) return "redirect_uri does not match.";
        if (pkceChallenge(verifier) !== stored.codeChallenge) return "The code_verifier does not match.";
        if (body.resource !== undefined && !sameResource(body.resource, urls.resource)) {
          return "The resource does not match.";
        }
        return null;
      });
    } else if (body.grant_type === "refresh_token") {
      if (!body.refresh_token) {
        return oauthError(reply, 400, "invalid_request", "refresh_token is required.");
      }
      result = await repository.refresh(body.refresh_token, client.id);
    } else {
      return oauthError(reply, 400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
    }

    if ("error" in result) return oauthError(reply, 400, "invalid_grant", result.error);
    return {
      access_token: result.tokens.accessToken,
      token_type: "Bearer",
      expires_in: result.tokens.expiresIn,
      refresh_token: result.tokens.refreshToken,
      scope: result.tokens.scopes.join(" "),
    };
  });

  app.post("/api/oauth/revoke", async (request, reply) => {
    const parsed = tokenBodySchema.safeParse(request.body ?? {});
    if (!parsed.success || !parsed.data.token) {
      return oauthError(reply, 400, "invalid_request", "token is required.");
    }
    const client = await authenticateClient(request, parsed.data);
    if (!client) {
      return oauthError(reply, 401, "invalid_client", "Client authentication failed.");
    }
    await repository.revokeToken(parsed.data.token, client.id);
    return reply.status(200).send({});
  });

  async function authenticateClient(
    request: FastifyRequest,
    body: z.infer<typeof tokenBodySchema>,
  ): Promise<OAuthClient | null> {
    const basic = parseBasicAuth(request.headers.authorization);
    const clientId = basic?.clientId ?? body.client_id;
    const secret = basic?.secret ?? body.client_secret;
    if (!clientId || !z.string().uuid().safeParse(clientId).success) return null;
    const client = await repository.getClient(clientId);
    if (!client) return null;
    if (client.tokenEndpointAuthMethod === "none") return client;
    return secret && client.clientSecretHash && secretMatches(secret, client.clientSecretHash)
      ? client
      : null;
  }
};

export function isAllowedRedirectUri(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:"
    && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

function sameResource(given: string, resource: string): boolean {
  return given.replace(/\/+$/u, "") === resource;
}

function cleanClientName(name: string | undefined): string {
  // The name is the client's own claim. Keep it short and printable.
  const cleaned = (name ?? "").replace(/[\p{C}]/gu, "").trim().slice(0, 60);
  return cleaned || "An assistant";
}

function withParams(base: string, params: Record<string, string | null | undefined>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, value);
  }
  return url.toString();
}

function parseBasicAuth(header: string | undefined): { clientId: string; secret: string } | null {
  if (!header?.toLowerCase().startsWith("basic ")) return null;
  const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon < 0) return null;
  try {
    return {
      clientId: decodeURIComponent(decoded.slice(0, colon)),
      secret: decodeURIComponent(decoded.slice(colon + 1)),
    };
  } catch {
    return null;
  }
}

function oauthError(
  reply: FastifyReply,
  status: number,
  error: string,
  description: string,
) {
  return reply.status(status).send({ error, error_description: description });
}

function parseParams(params: unknown): { id: string } {
  const parsed = requestParamsSchema.safeParse(params);
  if (!parsed.success) throw requestNotFound();
  return parsed.data;
}

function requestNotFound(): ApiError {
  return new ApiError(404, ErrorCode.NOT_FOUND, "This sign-in request was not found.");
}

function requestExpired(): ApiError {
  return new ApiError(
    410,
    ErrorCode.REQUEST_EXPIRED,
    "This request has expired or was already answered. Start again from your assistant.",
  );
}
