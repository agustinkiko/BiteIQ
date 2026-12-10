import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { z } from "zod";

import { requireUser } from "../../auth/guard.js";
import type { AuthenticatedUser } from "../../auth/types.js";
import type { BiteIqDatabase } from "../../db/client.js";
import { ApiError, ErrorCode } from "../../errors.js";
import { createGoalsRepository } from "../goals/repository.js";
import { answerCheckIn, loadCheckIn } from "./checkIn.js";
import {
  answerCheckInSchema,
  createWeighInSchema,
  dateRangeQuerySchema,
  updateWeighInSchema,
  weighInParamsSchema,
} from "./contracts.js";
import { addDays, localDateAt } from "./dates.js";
import { createWeightRepository, WeightRepositoryError } from "./repository.js";

export type WeightRoutesOptions = {
  db: BiteIqDatabase;
  resolveUser?: (request: FastifyRequest) => Promise<AuthenticatedUser>;
  now?: () => Date;
};

export const weightRoutes: FastifyPluginAsync<WeightRoutesOptions> = async (app, options) => {
  const weight = createWeightRepository(options.db);
  const goals = createGoalsRepository(options.db);
  const repositories = { weight, goals };
  const resolveUser = options.resolveUser ?? requireUser;
  const now = options.now ?? (() => new Date());

  app.get("/api/weigh-ins", async (request) => {
    const user = await resolveUser(request);
    const range = parseInput(dateRangeQuerySchema, request.query);
    return { weighIns: await weight.listWeighIns(user.id, range) };
  });

  app.post("/api/weigh-ins", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(createWeighInSchema, request.body);
    await assertNotFuture(user.id, input.localDate);
    return { weighIn: await weight.createWeighIn(user.id, input) };
  });

  app.patch("/api/weigh-ins/:id", async (request) => {
    const user = await resolveUser(request);
    const { id } = parseInput(weighInParamsSchema, request.params);
    const input = parseInput(updateWeighInSchema, request.body);
    if (input.localDate !== undefined) await assertNotFuture(user.id, input.localDate);
    try {
      const weighIn = await weight.updateWeighIn(user.id, id, input);
      if (!weighIn) throw weighInNotFound();
      return { weighIn };
    } catch (error) {
      if (error instanceof WeightRepositoryError) {
        throw new ApiError(409, ErrorCode.WEIGH_IN_DATE_TAKEN, "You already logged a weight for that day. Edit that one instead.");
      }
      throw error;
    }
  });

  app.delete("/api/weigh-ins/:id", async (request, reply) => {
    const user = await resolveUser(request);
    const { id } = parseInput(weighInParamsSchema, request.params);
    if (!(await weight.deleteWeighIn(user.id, id))) throw weighInNotFound();
    return reply.status(204).send();
  });

  app.get("/api/weight/trend", async (request) => {
    const user = await resolveUser(request);
    const range = parseInput(dateRangeQuerySchema, request.query);
    return weight.trend(user.id, range);
  });

  app.get("/api/check-ins/current", async (request) => {
    const user = await resolveUser(request);
    const context = await loadCheckIn(repositories, user.id, now());
    return { checkIn: context?.checkIn ?? null };
  });

  app.post("/api/check-ins/current", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(answerCheckInSchema, request.body);
    const context = await loadCheckIn(repositories, user.id, now());
    if (!context) {
      throw new ApiError(400, ErrorCode.INVALID_INPUT, "Set a goal first.");
    }
    const answer = await answerCheckIn(repositories, context, input);
    const goal = await goals.getGoal(user.id);
    return { answer, goal };
  });

  /** A weigh-in may be dated tomorrow at most, to allow for a phone in another timezone. */
  async function assertNotFuture(userId: string, localDate: string): Promise<void> {
    const profile = await goals.getProfile(userId);
    const today = localDateAt(now(), profile?.timezone ?? "UTC");
    if (localDate > addDays(today, 1)) {
      throw new ApiError(400, ErrorCode.INVALID_INPUT, "localDate: A weigh-in cannot be in the future.");
    }
  }
};

function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
      .join("; ");
    throw new ApiError(400, ErrorCode.INVALID_INPUT, message);
  }
  return parsed.data;
}

function weighInNotFound(): ApiError {
  return new ApiError(404, ErrorCode.WEIGH_IN_NOT_FOUND, "That weigh-in is no longer there.");
}
