import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { NodePgTransaction } from "drizzle-orm/node-postgres";

import type * as schema from "../../db/schema/index.js";

export type AccountTransaction = NodePgTransaction<
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

export type AccountDeleteHook = {
  name: string;
  /**
   * Runs inside the delete transaction, before the user row goes. Throwing
   * cancels the whole delete, so nothing is half removed.
   */
  run: (tx: AccountTransaction, account: { userId: string; email: string }) => Promise<void>;
};

/**
 * Work that must happen before the user row is deleted and its rows cascade.
 * Empty today: every table that holds a person's rows cascades from `user`.
 * A feature with shared rows (for example a household another member keeps)
 * adds its hook here.
 */
export const accountDeleteHooks: readonly AccountDeleteHook[] = [];
