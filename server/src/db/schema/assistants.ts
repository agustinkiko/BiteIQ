import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth.js";

const utcTimestamp = (name: string) => timestamp(name, { withTimezone: true });

/** The Assistants switches (M3): the most any assistant may be given. */
export const assistantSettings = pgTable("assistant_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  allowedScopes: text("allowed_scopes").array().notNull(),
  updatedAt: utcTimestamp("updated_at").defaultNow().notNull(),
});

/** An MCP client that registered itself (RFC 7591). It belongs to no one. */
export const oauthClients = pgTable(
  "oauth_clients",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientName: text("client_name").notNull(),
    redirectUris: text("redirect_uris").array().notNull(),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method").notNull(),
    clientSecretHash: text("client_secret_hash"),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "oauth_clients_auth_method_check",
      sql`${table.tokenEndpointAuthMethod} in ('none', 'client_secret_post', 'client_secret_basic')`,
    ),
    check(
      "oauth_clients_secret_check",
      sql`(${table.tokenEndpointAuthMethod} = 'none') = (${table.clientSecretHash} is null)`,
    ),
  ],
);

/** One person's approval of one client. Removing it revokes its tokens. */
export const assistantConnections = pgTable(
  "assistant_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => oauthClients.id, { onDelete: "cascade" }),
    clientName: text("client_name").notNull(),
    grantedScopes: text("granted_scopes").array().notNull(),
    lastUsedAt: utcTimestamp("last_used_at"),
    revokedAt: utcTimestamp("revoked_at"),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("assistant_connections_user_id_idx").on(table.userId)],
);

/**
 * A sign-in request from a client, from the authorize redirect until its code
 * is used. Only a hash of the code is stored.
 */
export const oauthAuthorizationRequests = pgTable(
  "oauth_authorization_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => oauthClients.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),
    state: text("state"),
    codeChallenge: text("code_challenge").notNull(),
    requestedScopes: text("requested_scopes").array().notNull(),
    resource: text("resource"),
    status: text("status").default("pending").notNull(),
    userId: uuid("user_id").references(() => user.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").references(
      () => assistantConnections.id,
      { onDelete: "cascade" },
    ),
    codeHash: text("code_hash").unique(),
    codeExpiresAt: utcTimestamp("code_expires_at"),
    codeUsedAt: utcTimestamp("code_used_at"),
    expiresAt: utcTimestamp("expires_at").notNull(),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "oauth_authorization_requests_status_check",
      sql`${table.status} in ('pending', 'approved', 'denied')`,
    ),
  ],
);

/** Access and refresh tokens, stored as SHA-256 hashes. */
export const oauthTokens = pgTable(
  "oauth_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => assistantConnections.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    resource: text("resource"),
    expiresAt: utcTimestamp("expires_at").notNull(),
    revokedAt: utcTimestamp("revoked_at"),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    check("oauth_tokens_kind_check", sql`${table.kind} in ('access', 'refresh')`),
    index("oauth_tokens_connection_id_idx").on(table.connectionId),
  ],
);

/** Everything an assistant did or tried (M5). `change` holds what Undo needs. */
export const assistantActivity = pgTable(
  "assistant_activity",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => assistantConnections.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    outcome: text("outcome").notNull(),
    summary: text("summary").notNull(),
    detail: text("detail"),
    missingScope: text("missing_scope"),
    change: jsonb("change"),
    undoneAt: utcTimestamp("undone_at"),
    allowedAt: utcTimestamp("allowed_at"),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "assistant_activity_outcome_check",
      sql`${table.outcome} in ('read', 'changed', 'refused')`,
    ),
    index("assistant_activity_user_id_created_at_idx").on(
      table.userId,
      table.createdAt,
    ),
  ],
);
