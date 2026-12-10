import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import { fromNodeHeaders } from "better-auth/node";

import type { BiteIqAuth } from "./auth/auth.js";
import { requireUser, setAuthenticatedUser } from "./auth/guard.js";
import type { SignUpMode } from "./config.js";
import type { BiteIqDatabase } from "./db/client.js";
import { ApiError, ErrorCode, registerErrorHandler } from "./errors.js";
import { accountRoutes } from "./modules/account/routes.js";
import { aiRoutes } from "./modules/ai/routes.js";
import { createSecretBox } from "./modules/ai/secretBox.js";
import { mcpRoutes } from "./modules/assistants/mcp.js";
import { isPublicOAuthPath, oauthRoutes } from "./modules/assistants/oauth.js";
import { assistantsRoutes } from "./modules/assistants/routes.js";
import { diaryRoutes } from "./modules/diary/routes.js";
import { foodRoutes } from "./modules/foods/routes.js";
import { goalsRoutes } from "./modules/goals/routes.js";
import { householdRoutes } from "./modules/household/routes.js";
import { recipesRoutes } from "./modules/recipes/routes.js";
import { weightRoutes } from "./modules/weight/routes.js";
import type { NutritionProviderRegistry } from "./providers/nutrition/types.js";

export type BuildAppOptions = {
  logger?: FastifyServerOptions["logger"];
  auth?: BiteIqAuth;
  db?: BiteIqDatabase;
  nutritionProviders?: NutritionProviderRegistry;
  checkDatabaseHealth?: () => Promise<void>;
  clientOrigins?: string[];
  googleSignIn?: boolean;
  /** Missing means closed. */
  signUp?: SignUpMode;
  /** True when the server can send email (verification and password reset). */
  emailEnabled?: boolean;
  /** The public site address. The MCP and OAuth addresses are built from it. */
  appUrl?: string;
  ai?: AppAiOptions;
};

/** What `GET /api/auth/sign-in-methods` tells the app, so it shows only what works. */
export type SignInMethods = {
  google: boolean;
  signUp: SignUpMode;
  email: boolean;
};

export type AppAiOptions = {
  /** The server's AUTH_SECRET. Provider API keys are encrypted with a key derived from it. */
  secret?: string;
  /** Tests pass a fake provider here. */
  fetch?: typeof fetch;
  timeoutMs?: number;
  readsPerMinute?: number;
};

const bodyLimit = 64 * 1024;
const redactedLogPaths = [
  "req.body",
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers['x-usda-api-key']",
  "body",
  "requestBody",
  "password",
  "newPassword",
  "token",
  "url",
  "callbackURL",
  "redirectTo",
  "req.url",
  "req.query",
  "cookie",
  "providerKey",
  "diaryContent",
  "access_token",
  "refresh_token",
  "code",
  "code_verifier",
  "client_secret",
  "req.query.code",
  "req.query.code_challenge",
  "apiKey",
  "*.apiKey",
  "apiKeyCiphertext",
  "*.apiKeyCiphertext",
  "image",
  "*.image",
  "thumbnail",
  "*.thumbnail",
  "req.headers['x-api-key']",
  "headers['x-api-key']",
  "headers.authorization",
  "headers.cookie",
  "headers['x-usda-api-key']",
];

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const requestedLogger = options.logger ?? true;
  const logger = requestedLogger === false
    ? false
    : {
        ...(requestedLogger === true ? {} : requestedLogger),
        redact: { paths: redactedLogPaths, remove: true },
      };
  const app = Fastify({
    logger,
    bodyLimit,
    logController: new LogController({ disableRequestLogging: true }),
  });

  registerErrorHandler(app);

  await app.register(cors, {
    origin: options.clientOrigins ?? [],
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });
  await app.register(rateLimit, {
    global: true,
    max: (request) => rateLimitMax[rateLimitGroup(request) ?? "food-search"],
    timeWindow: "1 minute",
    allowList: (request) => rateLimitGroup(request) === null,
    keyGenerator: (request) => `${rateLimitGroup(request)}:${request.ip}`,
    errorResponseBuilder: () => new ApiError(
      429,
      ErrorCode.RATE_LIMITED,
      "Too many requests. Try again shortly.",
    ),
  });

  app.get("/api/health/live", async () => ({ status: "ok" }));
  app.get("/api/health/ready", async () => {
    if (!options.checkDatabaseHealth) {
      throw databaseUnavailableError();
    }

    try {
      await options.checkDatabaseHealth();
    } catch {
      throw databaseUnavailableError();
    }

    return { status: "ready" };
  });

  if (options.auth) {
    registerAuthRoutes(app, options.auth, {
      google: options.googleSignIn === true,
      signUp: options.signUp ?? "closed",
      email: options.emailEnabled === true,
    });
  }

  app.addHook("preHandler", async (request) => {
    if (isPublicRequest(request)) {
      return;
    }

    if (options.auth) {
      const session = await options.auth.api.getSession({
        headers: fromNodeHeaders(request.headers),
      });

      if (session) {
        setAuthenticatedUser(request, {
          id: session.user.id,
          email: session.user.email,
          name: session.user.name,
        });
      }
    }

    await requireUser(request);
  });

  app.addHook("onResponse", async (request, reply) => {
    let userId: string | undefined;
    try {
      userId = (await requireUser(request)).id;
    } catch {
      userId = undefined;
    }

    request.log.info(
      {
        requestId: request.id,
        route: request.routeOptions.url ?? request.url.split("?", 1)[0],
        status: reply.statusCode,
        duration: reply.elapsedTime,
        ...(userId ? { userId } : {}),
      },
      "request completed",
    );
  });

  if (options.db) {
    if (!options.nutritionProviders) {
      throw new Error(
        "A nutrition provider registry is required when application routes are enabled.",
      );
    }

    await app.register(goalsRoutes, { db: options.db });
    await app.register(foodRoutes, {
      db: options.db,
      providers: options.nutritionProviders,
    });
    await app.register(diaryRoutes, { db: options.db });
    const ai = options.ai ?? {};
    await app.register(aiRoutes, {
      db: options.db,
      providers: options.nutritionProviders,
      secretBox: ai.secret ? createSecretBox(ai.secret) : null,
      ...(ai.fetch ? { fetch: ai.fetch } : {}),
      ...(ai.timeoutMs ? { timeoutMs: ai.timeoutMs } : {}),
      ...(ai.readsPerMinute ? { readsPerMinute: ai.readsPerMinute } : {}),
    });
    await app.register(householdRoutes, { db: options.db });
    await app.register(recipesRoutes, { db: options.db });
    await app.register(weightRoutes, { db: options.db });
    await app.register(accountRoutes, { db: options.db });

    if (!options.appUrl) {
      throw new Error("The public app URL is required when application routes are enabled.");
    }
    await app.register(oauthRoutes, { db: options.db, appUrl: options.appUrl });
    await app.register(assistantsRoutes, { db: options.db, appUrl: options.appUrl });
    await app.register(mcpRoutes, {
      db: options.db,
      appUrl: options.appUrl,
      providers: options.nutritionProviders,
    });
  }

  return app;
}

function databaseUnavailableError(): ApiError {
  return new ApiError(
    503,
    ErrorCode.DATABASE_UNAVAILABLE,
    "The database is unavailable.",
  );
}

function registerAuthRoutes(
  app: FastifyInstance,
  auth: BiteIqAuth,
  signInMethods: SignInMethods,
): void {
  app.get("/api/auth/sign-in-methods", async () => signInMethods);

  if (signInMethods.signUp === "closed") {
    app.post("/api/auth/sign-up/email", async (_request, reply) => {
      return reply.status(403).send({
        code: "SIGN_UP_DISABLED",
        message: "This server is private. Ask the person who runs it for an account.",
      });
    });
  }

  // The app has no "link an account" screen, and this library route does not
  // run the allowed-address check when it is given an ID token.
  app.all("/api/auth/link-social", async (_request, reply) => {
    return reply.status(403).send({
      code: "ACCOUNT_LINKING_DISABLED",
      message: "Account linking is not available.",
    });
  });

  app.all("/api/auth/*", async (request, reply) => {
    return forwardAuthRequest(auth, request, reply);
  });
}

async function forwardAuthRequest(
  auth: BiteIqAuth,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const url = new URL(request.url, "http://biteiq.local");
  if (url.pathname === "/api/auth/session") {
    url.pathname = "/api/auth/get-session";
  }

  const headers = fromNodeHeaders(request.headers);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const authRequest = new Request(url, {
    method: request.method,
    headers,
    ...(hasBody && request.body !== undefined
      ? { body: JSON.stringify(request.body) }
      : {}),
  });
  const response = await auth.handler(authRequest);

  if (
    url.pathname === "/api/auth/sign-in/email"
    && response.status === 401
  ) {
    return reply.status(401).send({
      code: "INVALID_EMAIL_OR_PASSWORD",
      message: "Invalid email or password",
    });
  }

  reply.status(response.status);
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() !== "set-cookie") {
      reply.header(key, value);
    }
  });

  const responseHeaders = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  const setCookies = responseHeaders.getSetCookie?.() ?? [];
  if (setCookies.length > 0) {
    reply.header("set-cookie", setCookies);
  } else {
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) {
      reply.header("set-cookie", setCookie);
    }
  }

  const body = await response.text();
  return body.length > 0 ? reply.send(body) : reply.send();
}

function isPublicRequest(request: FastifyRequest): boolean {
  const path = request.url.split("?", 1)[0];
  return path === "/api/health/live"
    || path === "/api/health/ready"
    || path?.startsWith("/api/auth/") === true
    // The MCP endpoint checks its own bearer token; OAuth clients have no session.
    || path === "/api/mcp"
    || isPublicOAuthPath(path ?? "");
}

type RateLimitGroup = "auth" | "account-data" | "food-search" | "oauth" | "mcp";

const rateLimitMax: Record<RateLimitGroup, number> = {
  auth: 10,
  "account-data": 10,
  "food-search": 60,
  oauth: 30,
  mcp: 120,
};

function isPasswordAuthAttempt(request: FastifyRequest): boolean {
  const path = request.url.split("?", 1)[0] ?? "";
  return [
    "/api/auth/sign-in",
    "/api/auth/sign-up",
    "/api/auth/change-password",
    "/api/auth/change-email",
    "/api/auth/request-password-reset",
    "/api/auth/forget-password",
    "/api/auth/reset-password",
    "/api/auth/send-verification-email",
    "/api/auth/verify-email",
  ].some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Export reads every row the person has; delete cannot be undone. */
function isAccountDataRequest(request: FastifyRequest): boolean {
  const path = request.url.split("?", 1)[0];
  return (request.method === "DELETE" && path === "/api/me")
    || (request.method === "GET" && path === "/api/me/export");
}

/** Requests outside every group are not rate-limited. */
function rateLimitGroup(request: FastifyRequest): RateLimitGroup | null {
  const path = request.url.split("?", 1)[0] ?? "";
  if (isPasswordAuthAttempt(request)) return "auth";
  if (isAccountDataRequest(request)) return "account-data";
  if (path === "/api/foods/search") return "food-search";
  if (path === "/api/mcp") return "mcp";
  if (path.startsWith("/api/oauth/") || path.startsWith("/.well-known/oauth-")) return "oauth";
  return null;
}
