import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import { requireUser } from "../../auth/guard.js";
import type { AuthenticatedUser } from "../../auth/types.js";
import type { BiteIqDatabase } from "../../db/client.js";
import { ApiError, ErrorCode } from "../../errors.js";
import { accountDeleteHooks, type AccountDeleteHook } from "./deleteHooks.js";
import { buildExport } from "./exportSections.js";
import { deleteAccount } from "./repository.js";

export type AccountRoutesOptions = {
  db: BiteIqDatabase;
  getUser?: (request: Parameters<typeof requireUser>[0]) => Promise<AuthenticatedUser>;
  deleteHooks?: readonly AccountDeleteHook[];
  now?: () => Date;
};

const deleteBodySchema = z.object({ confirmation: z.string().max(320) }).strict();

export const accountRoutes: FastifyPluginAsync<AccountRoutesOptions> = async (app, options) => {
  const getUser = options.getUser ?? requireUser;
  const hooks = options.deleteHooks ?? accountDeleteHooks;
  const now = options.now ?? (() => new Date());

  app.get("/api/me/export", async (request, reply) => {
    const user = await getUser(request);
    const exportedAt = now();
    const file = await buildExport(options.db, user.id, exportedAt);
    const date = exportedAt.toISOString().slice(0, 10);
    return reply
      .header("content-type", "application/json; charset=utf-8")
      .header("content-disposition", `attachment; filename="openbowl-export-${date}.json"`)
      .header("cache-control", "no-store")
      .send(JSON.stringify(file, null, 2));
  });

  app.delete("/api/me", async (request, reply) => {
    const user = await getUser(request);
    const parsed = deleteBodySchema.safeParse(request.body ?? {});
    if (!parsed.success || !confirms(parsed.data.confirmation, user.email)) {
      throw new ApiError(400, ErrorCode.INVALID_INPUT, "Type DELETE or your email to confirm.");
    }
    await deleteAccount(options.db, { userId: user.id, email: user.email }, hooks);
    request.log.info({ userId: user.id }, "account deleted");
    return reply.status(204).send();
  });
};

function confirms(typed: string, email: string): boolean {
  const value = typed.trim();
  return value === "DELETE" || value.toLowerCase() === email.trim().toLowerCase();
}
