import { eq, or } from "drizzle-orm";

import type { BiteIqDatabase } from "../../db/client.js";
import { user, verification } from "../../db/schema/index.js";
import type { AccountDeleteHook } from "./deleteHooks.js";

/**
 * Deletes the person and, through `on delete cascade`, every row that holds
 * their id. Hooks run first in the same transaction.
 */
export async function deleteAccount(
  db: BiteIqDatabase,
  account: { userId: string; email: string },
  hooks: readonly AccountDeleteHook[],
): Promise<void> {
  await db.transaction(async (tx) => {
    for (const hook of hooks) {
      await hook.run(tx, account);
    }
    // Auth tokens in `verification` name the person by id or email, not by a foreign key.
    await tx
      .delete(verification)
      .where(or(eq(verification.value, account.userId), eq(verification.identifier, account.email)));
    await tx.delete(user).where(eq(user.id, account.userId));
  });
}
