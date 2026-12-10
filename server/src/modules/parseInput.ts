import type { z } from "zod";

import { ApiError, ErrorCode } from "../errors.js";

/** Checks a request body or params against a schema and answers 400 with the reasons. */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
      .join("; ");
    throw new ApiError(400, ErrorCode.INVALID_INPUT, message);
  }
  return parsed.data;
}
