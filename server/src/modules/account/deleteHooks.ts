import type { BiteIqTransaction } from "../../db/client.js";
import { handOverKitchen } from "../household/repository.js";

export type AccountDeleteHook = {
  name: string;
  /**
   * Runs inside the delete transaction, before the user row goes. Throwing
   * cancels the whole delete, so nothing is half removed.
   */
  run: (tx: BiteIqTransaction, account: { userId: string; email: string }) => Promise<void>;
};

/**
 * Work that must happen before the user row is deleted and its rows cascade.
 * Anything not listed here relies on `on delete cascade` from `user`.
 */
export const accountDeleteHooks: readonly AccountDeleteHook[] = [
  {
    // The `kitchen_members_hand_over` trigger does the same on a plain delete; this keeps it explicit.
    name: "household: hand the kitchen to the longest-standing member, or delete it",
    run: async (tx, { userId }) => {
      await handOverKitchen(tx, userId);
    },
  },
];
