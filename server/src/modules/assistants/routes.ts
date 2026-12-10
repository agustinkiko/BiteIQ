import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import { requireUser } from "../../auth/guard.js";
import type { BiteIqDatabase } from "../../db/client.js";
import { assistantActivity } from "../../db/schema/index.js";
import { ApiError, ErrorCode } from "../../errors.js";
import { createDiaryRepository } from "../diary/repository.js";
import { assistantUrls } from "./oauth.js";
import {
  createAssistantsRepository,
  type ActivityChange,
} from "./repository.js";
import { assistantScopeSchema, SCOPE_LABELS, type AssistantScope } from "./scopes.js";

const idParamsSchema = z.object({ id: z.string().uuid() }).strict();
const accessSchema = z.object({ allowedScopes: z.array(assistantScopeSchema) }).strict();

type StoredActivity = typeof assistantActivity.$inferSelect;

export interface AssistantsRoutesOptions {
  db: BiteIqDatabase;
  appUrl: string;
}

/** The app's side of Flow 10: M3 (access, connections) and M5 (activity). */
export const assistantsRoutes: FastifyPluginAsync<AssistantsRoutesOptions> = async (
  app,
  options,
) => {
  const repository = createAssistantsRepository(options.db);
  const diary = createDiaryRepository(options.db);
  const urls = assistantUrls(options.appUrl);

  app.get("/api/assistants", async (request) => {
    const user = await requireUser(request);
    const [allowedScopes, connections] = await Promise.all([
      repository.allowedScopes(user.id),
      repository.listConnections(user.id),
    ]);
    return {
      mcpUrl: urls.resource,
      allowedScopes,
      connections: connections.map((connection) => ({
        id: connection.id,
        name: connection.clientName,
        scopes: connection.grantedScopes,
        lastUsedAt: connection.lastUsedAt?.toISOString() ?? null,
        createdAt: connection.createdAt.toISOString(),
      })),
    };
  });

  app.put("/api/assistants/access", async (request) => {
    const user = await requireUser(request);
    const parsed = accessSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ApiError(400, ErrorCode.INVALID_INPUT, "allowedScopes must list known scopes.");
    }
    return { allowedScopes: await repository.setAllowedScopes(user.id, parsed.data.allowedScopes) };
  });

  app.delete("/api/assistants/connections/:id", async (request) => {
    const user = await requireUser(request);
    const { id } = parseId(request.params);
    if (!(await repository.revokeConnection(user.id, id))) {
      throw new ApiError(404, ErrorCode.NOT_FOUND, "That assistant is not connected.");
    }
    return { removed: true };
  });

  app.get("/api/assistants/activity", async (request) => {
    const user = await requireUser(request);
    const rows = await repository.listActivity(user.id);
    return {
      activity: rows.map(({ activity, connection }) => activityDto(activity, connection.clientName)),
    };
  });

  app.post("/api/assistants/activity/:id/undo", async (request) => {
    const user = await requireUser(request);
    const { id } = parseId(request.params);
    const activity = (await repository.getActivity(user.id, id))?.activity;
    if (!activity || activity.outcome !== "changed" || !activity.change) {
      throw new ApiError(404, ErrorCode.NOT_FOUND, "There is nothing to undo here.");
    }
    const change = activity.change as ActivityChange;
    const result = change.kind === "entry"
      ? await diary.revertEntry(
          user.id,
          {
            entryId: change.entryId,
            expectedUpdatedAt: change.after?.updatedAt ?? null,
            restore: change.before,
          },
          (transaction) => repository.claimUndo(transaction, user.id, id),
        )
      : await repository.revertGoal(user.id, id, change);
    if (result === "pot_short") {
      throw new ApiError(
        409,
        ErrorCode.UNDO_CONFLICT,
        "The shared pot no longer has enough left to put this share back.",
      );
    }
    if (result === "changed_since") {
      throw new ApiError(
        409,
        ErrorCode.UNDO_CONFLICT,
        change.kind === "entry"
          ? "This entry changed after the assistant's change, so it can't be undone here. Edit it in the diary."
          : "Your goals changed after the assistant's change, so it can't be undone here. Edit them in Goals.",
      );
    }
    return { activity: await currentActivity(user.id, id) };
  });

  app.post("/api/assistants/activity/:id/allow", async (request) => {
    const user = await requireUser(request);
    const { id } = parseId(request.params);
    const activity = (await repository.getActivity(user.id, id))?.activity;
    const result = await repository.allowRefused(user.id, id);
    if (result === "not_found") {
      throw new ApiError(404, ErrorCode.NOT_FOUND, "There is nothing to allow here.");
    }
    if (result === "removed") {
      throw new ApiError(409, ErrorCode.SCOPE_TURNED_OFF, "This assistant was removed. Connect it again first.");
    }
    if (result === "turned_off") {
      const scope = activity?.missingScope as AssistantScope;
      throw new ApiError(
        409,
        ErrorCode.SCOPE_TURNED_OFF,
        `Turn on "${capitalize(SCOPE_LABELS[scope].replace("your", "my"))}" on Assistants first.`,
      );
    }
    return { activity: await currentActivity(user.id, id) };
  });

  async function currentActivity(userId: string, activityId: string) {
    const row = await repository.getActivity(userId, activityId);
    return row ? activityDto(row.activity, row.assistantName) : null;
  }
};

function activityDto(activity: StoredActivity, assistantName: string | null) {
  return {
    id: activity.id,
    assistantName,
    tool: activity.tool,
    outcome: activity.outcome,
    summary: activity.summary,
    detail: activity.detail,
    missingScope: activity.missingScope,
    createdAt: activity.createdAt.toISOString(),
    undoneAt: activity.undoneAt?.toISOString() ?? null,
    allowedAt: activity.allowedAt?.toISOString() ?? null,
    canUndo: activity.outcome === "changed" && activity.change !== null && activity.undoneAt === null,
  };
}

function parseId(params: unknown): { id: string } {
  const parsed = idParamsSchema.safeParse(params);
  if (!parsed.success) throw new ApiError(404, ErrorCode.NOT_FOUND, "Not found.");
  return parsed.data;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
