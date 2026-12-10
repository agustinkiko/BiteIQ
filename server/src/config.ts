import { z } from "zod";

export type ServerConfig = {
  nodeEnv: "development" | "test" | "production";
  host: string;
  port: number;
  databaseUrl: string;
  authSecret: string;
  appUrl: string;
  clientOrigins: string[];
  usdaApiKey?: string;
  signUp: SignUpMode;
  /** Only for tests and local runs. Production uses the public Open Food Facts API. */
  openFoodFactsUrl?: string;
  google?: GoogleSignInConfig;
  mail?: MailConfig;
};

/**
 * Who may create an account. `closed` keeps a server private: only Google
 * addresses in GOOGLE_ALLOWED_EMAILS may join. `open` lets anyone join with
 * email and password or Google.
 */
export type SignUpMode = "closed" | "open";

export type MailConfig = {
  host: string;
  port: number;
  /** True for TLS from the first byte (port 465). False starts plain and upgrades with STARTTLS when offered. */
  secure: boolean;
  auth?: { user: string; password: string };
  from: string;
};

export type GoogleSignInConfig = {
  clientId: string;
  clientSecret: string;
  /**
   * Lowercase addresses that may join while sign-up is closed. Never empty in
   * that mode, because an empty list would let no one in. Ignored when open.
   */
  allowedEmails: string[];
};

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().trim().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  AUTH_SECRET: z.string().min(1, "AUTH_SECRET is required"),
  APP_URL: z.string().url("APP_URL must be a valid URL"),
  CLIENT_ORIGINS: z.string().default("http://localhost:8081"),
  USDA_FDC_API_KEY: z.string().trim().optional(),
  OPEN_FOOD_FACTS_URL: z.string().trim().url("OPEN_FOOD_FACTS_URL must be a valid URL").optional(),
  GOOGLE_CLIENT_ID: z.string().trim().optional(),
  GOOGLE_CLIENT_SECRET: z.string().trim().optional(),
  GOOGLE_ALLOWED_EMAILS: z.string().trim().optional(),
  SIGN_UP: z.string().trim().toLowerCase().optional(),
  SMTP_HOST: z.string().trim().optional(),
  SMTP_PORT: z.string().trim().optional(),
  SMTP_USER: z.string().trim().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_SECURE: z.string().trim().toLowerCase().optional(),
  MAIL_FROM: z.string().trim().optional(),
});

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const parsed = environmentSchema.safeParse(env);

  if (!parsed.success) {
    throw new Error(
      `Invalid server configuration: ${parsed.error.issues.map((issue) => issue.message).join(", ")}`,
    );
  }

  const { NODE_ENV, HOST, PORT, DATABASE_URL, AUTH_SECRET, APP_URL, CLIENT_ORIGINS, USDA_FDC_API_KEY, OPEN_FOOD_FACTS_URL } = parsed.data;
  const clientOrigins = CLIENT_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean);

  if (clientOrigins.length === 0) {
    throw new Error("Invalid server configuration: CLIENT_ORIGINS must include at least one origin");
  }

  if (NODE_ENV === "production" && AUTH_SECRET.length < 32) {
    throw new Error("Invalid server configuration: AUTH_SECRET must be at least 32 characters in production");
  }

  if (
    NODE_ENV === "production"
    && clientOrigins.some(isExpoWildcardOrigin)
  ) {
    throw new Error(
      "Invalid server configuration: Expo wildcard origins are not allowed in production",
    );
  }

  const signUp = parseSignUpMode(parsed.data.SIGN_UP);
  const google = parseGoogleSignIn(parsed.data, signUp);
  const mail = parseMail(parsed.data);

  return {
    nodeEnv: NODE_ENV,
    host: HOST,
    port: PORT,
    databaseUrl: DATABASE_URL,
    authSecret: AUTH_SECRET,
    appUrl: APP_URL,
    clientOrigins,
    ...(USDA_FDC_API_KEY ? { usdaApiKey: USDA_FDC_API_KEY } : {}),
    signUp,
    ...(OPEN_FOOD_FACTS_URL ? { openFoodFactsUrl: OPEN_FOOD_FACTS_URL } : {}),
    ...(google ? { google } : {}),
    ...(mail ? { mail } : {}),
  };
}

function parseSignUpMode(value: string | undefined): SignUpMode {
  if (!value || value === "closed") return "closed";
  if (value === "open") return "open";
  throw new Error(
    "Invalid server configuration: SIGN_UP must be closed or open",
  );
}

function parseMail(env: {
  SMTP_HOST?: string | undefined;
  SMTP_PORT?: string | undefined;
  SMTP_USER?: string | undefined;
  SMTP_PASSWORD?: string | undefined;
  SMTP_SECURE?: string | undefined;
  MAIL_FROM?: string | undefined;
}): MailConfig | undefined {
  const host = env.SMTP_HOST ?? "";
  const user = env.SMTP_USER ?? "";
  const password = env.SMTP_PASSWORD ?? "";
  const from = env.MAIL_FROM ?? "";

  if (!host) {
    if (env.SMTP_PORT || user || password || env.SMTP_SECURE || from) {
      throw new Error(
        "Invalid server configuration: SMTP_HOST is required when any other SMTP or MAIL_FROM setting is present",
      );
    }
    return undefined;
  }

  const port = env.SMTP_PORT ? Number(env.SMTP_PORT) : 587;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("Invalid server configuration: SMTP_PORT must be a port number");
  }

  let secure = port === 465;
  if (env.SMTP_SECURE === "true") secure = true;
  else if (env.SMTP_SECURE === "false") secure = false;
  else if (env.SMTP_SECURE) {
    throw new Error("Invalid server configuration: SMTP_SECURE must be true or false");
  }

  if (Boolean(user) !== Boolean(password)) {
    throw new Error(
      "Invalid server configuration: SMTP_USER and SMTP_PASSWORD must be set together",
    );
  }

  if (!from) {
    throw new Error("Invalid server configuration: MAIL_FROM is required when SMTP_HOST is set");
  }

  return {
    host,
    port,
    secure,
    ...(user ? { auth: { user, password } } : {}),
    from,
  };
}

function parseGoogleSignIn(
  env: {
    GOOGLE_CLIENT_ID?: string | undefined;
    GOOGLE_CLIENT_SECRET?: string | undefined;
    GOOGLE_ALLOWED_EMAILS?: string | undefined;
  },
  signUp: SignUpMode,
): GoogleSignInConfig | undefined {
  const clientId = env.GOOGLE_CLIENT_ID ?? "";
  const clientSecret = env.GOOGLE_CLIENT_SECRET ?? "";
  const allowedEmails = (env.GOOGLE_ALLOWED_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

  if (!clientId && !clientSecret && allowedEmails.length === 0) {
    return undefined;
  }

  if (!clientId || !clientSecret) {
    throw new Error(
      "Invalid server configuration: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together",
    );
  }

  if (allowedEmails.length === 0 && signUp === "closed") {
    throw new Error(
      "Invalid server configuration: GOOGLE_ALLOWED_EMAILS must list at least one address when Google sign-in is on and SIGN_UP is closed",
    );
  }

  const invalid = allowedEmails.find((email) => !z.string().email().safeParse(email).success);
  if (invalid !== undefined) {
    throw new Error(
      "Invalid server configuration: GOOGLE_ALLOWED_EMAILS must be a comma-separated list of email addresses",
    );
  }

  return { clientId, clientSecret, allowedEmails };
}

function isExpoWildcardOrigin(origin: string): boolean {
  const normalized = origin.toLowerCase();
  return (normalized.startsWith("exp://") || normalized.startsWith("expo://"))
    && (normalized.includes("*") || normalized.includes("?"));
}
