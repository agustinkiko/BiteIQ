import type { FastifyPluginAsync, FastifyRequest } from "fastify";

import { requireUser } from "../../auth/guard.js";
import type { AuthenticatedUser } from "../../auth/types.js";
import type { BiteIqDatabase } from "../../db/client.js";
import { ApiError, ErrorCode } from "../../errors.js";
import { parseInput } from "../parseInput.js";
import {
  createInviteSchema,
  createKitchenSchema,
  inviteTokenSchema,
  memberParamsSchema,
} from "./contracts.js";
import { createHouseholdRepository, HouseholdError } from "./repository.js";

export interface HouseholdRoutesOptions {
  db: BiteIqDatabase;
  resolveUser?: (request: FastifyRequest) => Promise<AuthenticatedUser>;
  now?: () => Date;
}

/** Kitchens: members, invites, leave and remove. Recipes and pots are in the recipes module. */
export const householdRoutes: FastifyPluginAsync<HouseholdRoutesOptions> = async (
  app,
  options,
) => {
  const repository = createHouseholdRepository(options.db);
  const resolveUser = options.resolveUser ?? requireUser;
  const now = options.now ?? (() => new Date());

  app.get("/api/household", async (request) => {
    const user = await resolveUser(request);
    return { household: await repository.get(user.id) };
  });

  app.post("/api/household", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(createKitchenSchema, request.body);
    return { household: await withHouseholdErrors(() => repository.create(user.id, input)) };
  });

  app.post("/api/household/invites", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(createInviteSchema, request.body);
    return {
      invite: await withHouseholdErrors(() =>
        repository.createInvite(user.id, input.clientId, now()),
      ),
    };
  });

  app.post("/api/household/invites/preview", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(inviteTokenSchema, request.body);
    return {
      invite: await withHouseholdErrors(() =>
        repository.previewInvite(user.id, input.token, now()),
      ),
    };
  });

  app.post("/api/household/join", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(inviteTokenSchema, request.body);
    return {
      household: await withHouseholdErrors(() => repository.join(user.id, input.token, now())),
    };
  });

  app.post("/api/household/leave", async (request) => {
    const user = await resolveUser(request);
    await withHouseholdErrors(() => repository.leave(user.id));
    return { household: null };
  });

  app.delete("/api/household/members/:userId", async (request) => {
    const user = await resolveUser(request);
    const params = parseInput(memberParamsSchema, request.params);
    return {
      household: await withHouseholdErrors(() =>
        repository.removeMember(user.id, params.userId),
      ),
    };
  });
};

async function withHouseholdErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!(error instanceof HouseholdError)) throw error;
    switch (error.code) {
      case "NOT_IN_KITCHEN":
        throw new ApiError(404, ErrorCode.KITCHEN_NOT_FOUND, error.message);
      case "MEMBER_NOT_FOUND":
        throw new ApiError(404, ErrorCode.KITCHEN_NOT_FOUND, error.message);
      case "ALREADY_IN_KITCHEN":
        throw new ApiError(409, ErrorCode.ALREADY_IN_KITCHEN, error.message);
      case "OWNER_ONLY":
        throw new ApiError(403, ErrorCode.FORBIDDEN, error.message);
      case "INVITE_NOT_FOUND":
      case "INVITE_USED":
      case "INVITE_EXPIRED":
      case "OWN_INVITE":
        throw new ApiError(410, ErrorCode.INVITE_INVALID, error.message);
    }
  }
}
