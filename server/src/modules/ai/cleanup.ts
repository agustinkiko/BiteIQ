import type { FastifyBaseLogger } from "fastify";

import type { BiteIqDatabase } from "../../db/client.js";
import { createAiRepository } from "./repository.js";

const HOUR_MS = 60 * 60 * 1000;

/** Runs the photo cleanup now and every hour. Returns a function that stops it. */
export function startPhotoCleanup(db: BiteIqDatabase, log: FastifyBaseLogger): () => void {
  const repository = createAiRepository(db);
  const run = () => {
    repository
      .cleanupPhotos(new Date())
      .then((result) => {
        if (result.imagesDropped > 0 || result.unloggedDeleted > 0) {
          log.info(result, "meal photo cleanup");
        }
      })
      .catch((error: unknown) => log.warn({ err: error }, "meal photo cleanup failed"));
  };
  run();
  const timer = setInterval(run, HOUR_MS);
  timer.unref();
  return () => clearInterval(timer);
}
