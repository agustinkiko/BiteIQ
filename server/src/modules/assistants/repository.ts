import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import {
  and,
  desc,
  eq,
  gt,
  isNull,
  TransactionRollbackError,
} from "drizzle-orm";

import type { BiteIqDatabase, BiteIqTransaction } from "../../db/client.js";
import {
  assistantActivity,
  assistantConnections,
  assistantSettings,
  oauthAuthorizationRequests,
  oauthClients,
  oauthTokens,
  userGoals,
} from "../../db/schema/index.js";
import type { EntrySnapshot } from "../diary/repository.js";
import {
  DEFAULT_ALLOWED_SCOPES,
  intersectScopes,
  sortScopes,
  type AssistantScope,
} from "./scopes.js";

export const AUTHORIZATION_REQUEST_TTL_MS = 15 * 60 * 1000;
export const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

type StoredGoal = typeof userGoals.$inferSelect;
export type GoalSnapshot = Omit<StoredGoal, "createdAt" | "updatedAt"> & {
  createdAt: string;
  updatedAt: string;
};

/** What Undo needs: the thing as it was before, and as the assistant left it. */
export type ActivityChange =
  | {
      kind: "entry";
      entryId: string;
      before: EntrySnapshot | null;
      after: EntrySnapshot | null;
    }
  | { kind: "goal"; before: GoalSnapshot; after: GoalSnapshot };

export type ActivityOutcome = "read" | "changed" | "refused";

export interface NewActivity {
  userId: string;
  connectionId: string;
  tool: string;
  outcome: ActivityOutcome;
  summary: string;
  detail?: string | null;
  missingScope?: AssistantScope | null;
  change?: ActivityChange | null;
}

export type Connection = typeof assistantConnections.$inferSelect;
export type OAuthClient = typeof oauthClients.$inferSelect;
export type AuthorizationRequest = typeof oauthAuthorizationRequests.$inferSelect;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scopes: AssistantScope[];
}

/** A high-entropy secret with a readable prefix, so a leaked one is easy to spot. */
export function newSecret(prefix: "obac" | "obat" | "obrt" | "obcs"): string {
  return `${prefix}_${randomBytes(32).toString("base64url")}`;
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function secretMatches(secret: string, hash: string): boolean {
  const given = Buffer.from(hashSecret(secret), "hex");
  const stored = Buffer.from(hash, "hex");
  return given.length === stored.length && timingSafeEqual(given, stored);
}

export function createAssistantsRepository(db: BiteIqDatabase) {
  async function allowedScopes(
    executor: BiteIqDatabase | BiteIqTransaction,
    userId: string,
  ): Promise<AssistantScope[]> {
    const [row] = await executor
      .select({ allowedScopes: assistantSettings.allowedScopes })
      .from(assistantSettings)
      .where(eq(assistantSettings.userId, userId))
      .limit(1);
    return row ? sortScopes(row.allowedScopes) : [...DEFAULT_ALLOWED_SCOPES];
  }

  async function issueTokens(
    transaction: BiteIqTransaction,
    connection: Connection,
    resource: string | null,
  ): Promise<IssuedTokens> {
    const accessToken = newSecret("obat");
    const refreshToken = newSecret("obrt");
    const now = Date.now();
    await transaction.insert(oauthTokens).values([
      {
        connectionId: connection.id,
        kind: "access",
        tokenHash: hashSecret(accessToken),
        resource,
        expiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
      },
      {
        connectionId: connection.id,
        kind: "refresh",
        tokenHash: hashSecret(refreshToken),
        resource,
        expiresAt: new Date(now + REFRESH_TOKEN_TTL_MS),
      },
    ]);
    return {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      scopes: sortScopes(connection.grantedScopes),
    };
  }

  async function revokeConnectionTokens(
    executor: BiteIqDatabase | BiteIqTransaction,
    connectionId: string,
  ): Promise<void> {
    await executor
      .update(oauthTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(oauthTokens.connectionId, connectionId), isNull(oauthTokens.revokedAt)));
  }

  return {
    allowedScopes: (userId: string) => allowedScopes(db, userId),

    /** Saves the M3 switches and takes a scope that is now off from every assistant. */
    async setAllowedScopes(
      userId: string,
      scopes: AssistantScope[],
    ): Promise<AssistantScope[]> {
      const allowed = sortScopes(scopes);
      return db.transaction(async (transaction) => {
        await transaction
          .insert(assistantSettings)
          .values({ userId, allowedScopes: allowed, updatedAt: new Date() })
          .onConflictDoUpdate({
            target: assistantSettings.userId,
            set: { allowedScopes: allowed, updatedAt: new Date() },
          });
        const connections = await transaction
          .select()
          .from(assistantConnections)
          .where(and(eq(assistantConnections.userId, userId), isNull(assistantConnections.revokedAt)))
          .for("update");
        for (const connection of connections) {
          const kept = intersectScopes(connection.grantedScopes, allowed);
          if (kept.length !== connection.grantedScopes.length) {
            await transaction
              .update(assistantConnections)
              .set({ grantedScopes: kept })
              .where(eq(assistantConnections.id, connection.id));
          }
        }
        return allowed;
      });
    },

    async createClient(input: {
      clientName: string;
      redirectUris: string[];
      tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
      clientSecretHash: string | null;
    }): Promise<OAuthClient> {
      const [client] = await db.insert(oauthClients).values(input).returning();
      return client!;
    },

    async getClient(clientId: string): Promise<OAuthClient | null> {
      const [client] = await db
        .select()
        .from(oauthClients)
        .where(eq(oauthClients.id, clientId))
        .limit(1);
      return client ?? null;
    },

    async createAuthorizationRequest(input: {
      clientId: string;
      redirectUri: string;
      state: string | null;
      codeChallenge: string;
      requestedScopes: AssistantScope[];
      resource: string | null;
    }): Promise<AuthorizationRequest> {
      const [request] = await db
        .insert(oauthAuthorizationRequests)
        .values({
          ...input,
          expiresAt: new Date(Date.now() + AUTHORIZATION_REQUEST_TTL_MS),
        })
        .returning();
      return request!;
    },

    async getAuthorizationRequest(
      requestId: string,
    ): Promise<{ request: AuthorizationRequest; client: OAuthClient } | null> {
      const [row] = await db
        .select({ request: oauthAuthorizationRequests, client: oauthClients })
        .from(oauthAuthorizationRequests)
        .innerJoin(oauthClients, eq(oauthClients.id, oauthAuthorizationRequests.clientId))
        .where(eq(oauthAuthorizationRequests.id, requestId))
        .limit(1);
      return row ?? null;
    },

    /**
     * Records the person's answer. On approve it makes or updates their
     * connection for this client and returns a one-use code.
     */
    async decide(
      requestId: string,
      userId: string,
      decision: { approve: true; scopes: AssistantScope[] } | { approve: false },
    ): Promise<
      | { status: "approved"; request: AuthorizationRequest; code: string }
      | { status: "denied"; request: AuthorizationRequest }
      | { status: "gone" }
    > {
      return db.transaction(async (transaction) => {
        const [row] = await transaction
          .select({ request: oauthAuthorizationRequests, client: oauthClients })
          .from(oauthAuthorizationRequests)
          .innerJoin(oauthClients, eq(oauthClients.id, oauthAuthorizationRequests.clientId))
          .where(eq(oauthAuthorizationRequests.id, requestId))
          .limit(1)
          .for("update", { of: oauthAuthorizationRequests });
        if (!row || row.request.status !== "pending" || row.request.expiresAt.getTime() <= Date.now()) {
          return { status: "gone" as const };
        }
        if (!decision.approve) {
          const [denied] = await transaction
            .update(oauthAuthorizationRequests)
            .set({ status: "denied", userId })
            .where(eq(oauthAuthorizationRequests.id, requestId))
            .returning();
          return { status: "denied" as const, request: denied! };
        }

        const granted = intersectScopes(decision.scopes, await allowedScopes(transaction, userId));
        const [existing] = await transaction
          .select()
          .from(assistantConnections)
          .where(
            and(
              eq(assistantConnections.userId, userId),
              eq(assistantConnections.clientId, row.client.id),
              isNull(assistantConnections.revokedAt),
            ),
          )
          .limit(1)
          .for("update");
        const [connection] = existing
          ? await transaction
              .update(assistantConnections)
              .set({ grantedScopes: granted, clientName: row.client.clientName })
              .where(eq(assistantConnections.id, existing.id))
              .returning()
          : await transaction
              .insert(assistantConnections)
              .values({
                userId,
                clientId: row.client.id,
                clientName: row.client.clientName,
                grantedScopes: granted,
              })
              .returning();

        const code = newSecret("obac");
        const [approved] = await transaction
          .update(oauthAuthorizationRequests)
          .set({
            status: "approved",
            userId,
            connectionId: connection!.id,
            codeHash: hashSecret(code),
            codeExpiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
          })
          .where(eq(oauthAuthorizationRequests.id, requestId))
          .returning();
        return { status: "approved" as const, request: approved!, code };
      });
    },

    /**
     * Trades a code for tokens once. `check` validates the client, redirect and
     * PKCE verifier against the stored request. A second use of a code revokes
     * the tokens the first use issued (OAuth 2.1, section 4.1.3).
     */
    async exchangeCode(
      code: string,
      check: (request: AuthorizationRequest) => string | null,
    ): Promise<{ tokens: IssuedTokens } | { error: string }> {
      return db.transaction(async (transaction) => {
        const [request] = await transaction
          .select()
          .from(oauthAuthorizationRequests)
          .where(eq(oauthAuthorizationRequests.codeHash, hashSecret(code)))
          .limit(1)
          .for("update");
        if (!request || !request.connectionId || !request.codeExpiresAt) {
          return { error: "The code is not valid." };
        }
        if (request.codeUsedAt) {
          await revokeConnectionTokens(transaction, request.connectionId);
          return { error: "The code was already used." };
        }
        if (request.codeExpiresAt.getTime() <= Date.now()) {
          return { error: "The code has expired." };
        }
        const problem = check(request);
        if (problem) return { error: problem };

        await transaction
          .update(oauthAuthorizationRequests)
          .set({ codeUsedAt: new Date() })
          .where(eq(oauthAuthorizationRequests.id, request.id));
        const [connection] = await transaction
          .select()
          .from(assistantConnections)
          .where(and(eq(assistantConnections.id, request.connectionId), isNull(assistantConnections.revokedAt)))
          .limit(1);
        if (!connection) return { error: "Access was removed." };
        return { tokens: await issueTokens(transaction, connection, request.resource) };
      });
    },

    /**
     * Swaps a refresh token for a new pair. The old one stops working. Using a
     * rotated-out refresh token again revokes every token of that connection.
     */
    async refresh(
      refreshToken: string,
      clientId: string,
    ): Promise<{ tokens: IssuedTokens } | { error: string }> {
      return db.transaction(async (transaction) => {
        const [row] = await transaction
          .select({ token: oauthTokens, connection: assistantConnections })
          .from(oauthTokens)
          .innerJoin(assistantConnections, eq(assistantConnections.id, oauthTokens.connectionId))
          .where(and(eq(oauthTokens.tokenHash, hashSecret(refreshToken)), eq(oauthTokens.kind, "refresh")))
          .limit(1)
          .for("update", { of: oauthTokens });
        if (!row || row.connection.clientId !== clientId) {
          return { error: "The refresh token is not valid." };
        }
        if (row.token.revokedAt) {
          await revokeConnectionTokens(transaction, row.connection.id);
          return { error: "The refresh token was already used." };
        }
        if (row.connection.revokedAt || row.token.expiresAt.getTime() <= Date.now()) {
          return { error: "The refresh token has expired or access was removed." };
        }
        await transaction
          .update(oauthTokens)
          .set({ revokedAt: new Date() })
          .where(eq(oauthTokens.id, row.token.id));
        return { tokens: await issueTokens(transaction, row.connection, row.token.resource) };
      });
    },

    /** RFC 7009: revoke one token of this client. Unknown tokens are not an error. */
    async revokeToken(token: string, clientId: string): Promise<void> {
      const [row] = await db
        .select({ id: oauthTokens.id, clientId: assistantConnections.clientId })
        .from(oauthTokens)
        .innerJoin(assistantConnections, eq(assistantConnections.id, oauthTokens.connectionId))
        .where(eq(oauthTokens.tokenHash, hashSecret(token)))
        .limit(1);
      if (!row || row.clientId !== clientId) return;
      await db
        .update(oauthTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(oauthTokens.id, row.id), isNull(oauthTokens.revokedAt)));
    },

    /** The connection behind a live access token, and marks it used. */
    async authenticate(accessToken: string): Promise<Connection | null> {
      const now = new Date();
      const [row] = await db
        .select({ connection: assistantConnections })
        .from(oauthTokens)
        .innerJoin(assistantConnections, eq(assistantConnections.id, oauthTokens.connectionId))
        .where(
          and(
            eq(oauthTokens.tokenHash, hashSecret(accessToken)),
            eq(oauthTokens.kind, "access"),
            isNull(oauthTokens.revokedAt),
            gt(oauthTokens.expiresAt, now),
            isNull(assistantConnections.revokedAt),
          ),
        )
        .limit(1);
      if (!row) return null;
      await db
        .update(assistantConnections)
        .set({ lastUsedAt: now })
        .where(eq(assistantConnections.id, row.connection.id));
      return { ...row.connection, lastUsedAt: now };
    },

    /** Scopes the connection holds now, cut to the person's current M3 switches. */
    async effectiveScopes(connection: Connection): Promise<AssistantScope[]> {
      const [current] = await db
        .select({ grantedScopes: assistantConnections.grantedScopes })
        .from(assistantConnections)
        .where(eq(assistantConnections.id, connection.id))
        .limit(1);
      return intersectScopes(
        current?.grantedScopes ?? [],
        await allowedScopes(db, connection.userId),
      );
    },

    async listConnections(userId: string): Promise<Connection[]> {
      return db
        .select()
        .from(assistantConnections)
        .where(and(eq(assistantConnections.userId, userId), isNull(assistantConnections.revokedAt)))
        .orderBy(desc(assistantConnections.createdAt));
    },

    /** Remove: the connection and all its tokens stop working at once. */
    async revokeConnection(userId: string, connectionId: string): Promise<boolean> {
      return db.transaction(async (transaction) => {
        const [revoked] = await transaction
          .update(assistantConnections)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(assistantConnections.id, connectionId),
              eq(assistantConnections.userId, userId),
              isNull(assistantConnections.revokedAt),
            ),
          )
          .returning({ id: assistantConnections.id });
        if (!revoked) return false;
        await revokeConnectionTokens(transaction, connectionId);
        return true;
      });
    },

    recordActivity,

    recordActivityNow(activity: NewActivity): Promise<void> {
      return recordActivity(db, activity);
    },

    async listActivity(userId: string, limit = 100) {
      return db
        .select({ activity: assistantActivity, connection: assistantConnections })
        .from(assistantActivity)
        .innerJoin(assistantConnections, eq(assistantConnections.id, assistantActivity.connectionId))
        .where(eq(assistantActivity.userId, userId))
        .orderBy(desc(assistantActivity.createdAt), desc(assistantActivity.id))
        .limit(limit);
    },

    async getActivity(userId: string, activityId: string) {
      const [row] = await db
        .select({ activity: assistantActivity, assistantName: assistantConnections.clientName })
        .from(assistantActivity)
        .innerJoin(assistantConnections, eq(assistantConnections.id, assistantActivity.connectionId))
        .where(and(eq(assistantActivity.id, activityId), eq(assistantActivity.userId, userId)))
        .limit(1);
      return row ?? null;
    },

    claimUndo,

    /** Puts the goal row back as it was, if it is still as the assistant left it. */
    async revertGoal(
      userId: string,
      activityId: string,
      change: { before: GoalSnapshot; after: GoalSnapshot },
    ): Promise<"reverted" | "already_undone" | "changed_since"> {
      return db.transaction(async (transaction) => {
        if (!(await claimUndo(transaction, userId, activityId))) {
          return "already_undone" as const;
        }
        const [goal] = await transaction
          .select()
          .from(userGoals)
          .where(eq(userGoals.userId, userId))
          .limit(1)
          .for("update");
        if (!goal || goal.updatedAt.toISOString() !== change.after.updatedAt) {
          transaction.rollback();
        }
        // Only what the tool changed goes back. Weigh-ins move currentWeightKg
        // and the person owns the Adaptive switch; both keep today's value.
        await transaction
          .update(userGoals)
          .set({
            ...change.before,
            currentWeightKg: goal.currentWeightKg,
            adaptiveTarget: goal.adaptiveTarget,
            createdAt: new Date(change.before.createdAt),
            updatedAt: new Date(change.before.updatedAt),
          })
          .where(eq(userGoals.userId, userId));
        return "reverted" as const;
      }).catch((error: unknown) => {
        if (error instanceof TransactionRollbackError) {
          return "changed_since" as const;
        }
        throw error;
      });
    },

    /** "Allow" on a refused action: gives that scope to that assistant, within M3. */
    async allowRefused(
      userId: string,
      activityId: string,
    ): Promise<"allowed" | "not_found" | "turned_off" | "removed"> {
      return db.transaction(async (transaction) => {
        const [row] = await transaction
          .select({ activity: assistantActivity, connection: assistantConnections })
          .from(assistantActivity)
          .innerJoin(assistantConnections, eq(assistantConnections.id, assistantActivity.connectionId))
          .where(
            and(
              eq(assistantActivity.id, activityId),
              eq(assistantActivity.userId, userId),
              eq(assistantActivity.outcome, "refused"),
            ),
          )
          .limit(1)
          .for("update", { of: assistantConnections });
        const scope = row?.activity.missingScope;
        if (!row || !scope) return "not_found" as const;
        if (row.connection.revokedAt) return "removed" as const;
        if (!(await allowedScopes(transaction, userId)).includes(scope as AssistantScope)) {
          return "turned_off" as const;
        }
        await transaction
          .update(assistantConnections)
          .set({ grantedScopes: sortScopes([...row.connection.grantedScopes, scope]) })
          .where(eq(assistantConnections.id, row.connection.id));
        await transaction
          .update(assistantActivity)
          .set({ allowedAt: new Date() })
          .where(
            and(
              eq(assistantActivity.connectionId, row.connection.id),
              eq(assistantActivity.missingScope, scope),
              isNull(assistantActivity.allowedAt),
            ),
          );
        return "allowed" as const;
      });
    },
  };
}

export type AssistantsRepository = ReturnType<typeof createAssistantsRepository>;

async function recordActivity(
  executor: BiteIqDatabase | BiteIqTransaction,
  activity: NewActivity,
): Promise<void> {
  await executor.insert(assistantActivity).values({
    userId: activity.userId,
    connectionId: activity.connectionId,
    tool: activity.tool,
    outcome: activity.outcome,
    summary: activity.summary,
    detail: activity.detail ?? null,
    missingScope: activity.missingScope ?? null,
    change: activity.change ?? null,
  });
}

/**
 * Marks a change undone. Only the first claim gets `true`; the row lock makes
 * a second, concurrent Undo wait and then see it already undone.
 */
async function claimUndo(
  transaction: BiteIqTransaction,
  userId: string,
  activityId: string,
): Promise<boolean> {
  const claimed = await transaction
    .update(assistantActivity)
    .set({ undoneAt: new Date() })
    .where(
      and(
        eq(assistantActivity.id, activityId),
        eq(assistantActivity.userId, userId),
        eq(assistantActivity.outcome, "changed"),
        isNull(assistantActivity.undoneAt),
      ),
    )
    .returning({ id: assistantActivity.id });
  return claimed.length === 1;
}

export function goalSnapshot(goal: StoredGoal): GoalSnapshot {
  return {
    ...goal,
    createdAt: goal.createdAt.toISOString(),
    updatedAt: goal.updatedAt.toISOString(),
  };
}
