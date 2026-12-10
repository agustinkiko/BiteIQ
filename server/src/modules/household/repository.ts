import { createHash, randomBytes } from "node:crypto";

import { and, asc, eq, sql } from "drizzle-orm";

import type { BiteIqDatabase, BiteIqTransaction } from "../../db/client.js";
import {
  kitchenInvites,
  kitchenMembers,
  kitchens,
} from "../../db/schema/index.js";
import {
  DEFAULT_KITCHEN_NAME,
  INVITE_LIFETIME_MS,
  OPEN_POT_HOURS,
  type CreateKitchenInput,
  type CreatedInviteDto,
  type HouseholdDto,
  type InvitePreviewDto,
  type KitchenRole,
} from "./contracts.js";

export class HouseholdError extends Error {
  public constructor(
    public readonly code:
      | "NOT_IN_KITCHEN"
      | "ALREADY_IN_KITCHEN"
      | "OWNER_ONLY"
      | "MEMBER_NOT_FOUND"
      | "INVITE_NOT_FOUND"
      | "INVITE_USED"
      | "INVITE_EXPIRED"
      | "OWN_INVITE",
    message: string,
  ) {
    super(message);
    this.name = "HouseholdError";
  }
}

type Executor = BiteIqDatabase | BiteIqTransaction;
type Membership = { kitchenId: string; role: KitchenRole };

export function createHouseholdRepository(db: BiteIqDatabase) {
  return {
    async get(userId: string): Promise<HouseholdDto | null> {
      const membership = await findMembership(db, userId);
      return membership ? loadHousehold(db, userId, membership) : null;
    },

    /** Starts a kitchen with this person as its owner. A retry with the same `clientId` returns it. */
    async create(userId: string, input: CreateKitchenInput): Promise<HouseholdDto> {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const membership = await findMembership(tx, userId);
        if (membership) {
          const [kitchen] = await tx
            .select({ clientId: kitchens.clientId })
            .from(kitchens)
            .where(eq(kitchens.id, membership.kitchenId));
          if (kitchen?.clientId !== input.clientId) {
            throw new HouseholdError(
              "ALREADY_IN_KITCHEN",
              "You are already in a kitchen. Leave it before you start a new one.",
            );
          }
          return loadHousehold(tx, userId, membership);
        }
        const [kitchen] = await tx
          .insert(kitchens)
          .values({ clientId: input.clientId, name: input.name ?? DEFAULT_KITCHEN_NAME })
          .returning({ id: kitchens.id });
        await tx
          .insert(kitchenMembers)
          .values({ kitchenId: kitchen!.id, userId, role: "owner" });
        return loadHousehold(tx, userId, { kitchenId: kitchen!.id, role: "owner" });
      });
    },

    /**
     * Makes a link that works once and expires in 7 days. Any member can
     * invite. A retry with the same `clientId` keeps one invite and gives it a
     * new token, because only the hash of the old one is stored.
     */
    async createInvite(userId: string, clientId: string, now = new Date()): Promise<CreatedInviteDto> {
      return db.transaction(async (tx) => {
        const membership = await findMembership(tx, userId);
        if (!membership) throw notInKitchen();
        const token = randomBytes(32).toString("base64url");
        const expiresAt = new Date(now.getTime() + INVITE_LIFETIME_MS);
        const [existing] = await tx
          .select()
          .from(kitchenInvites)
          .where(and(eq(kitchenInvites.createdBy, userId), eq(kitchenInvites.clientId, clientId)))
          .for("update");
        if (existing) {
          if (existing.usedAt || existing.kitchenId !== membership.kitchenId) {
            throw new HouseholdError("INVITE_USED", "That invite was already used. Make a new one.");
          }
          await tx
            .update(kitchenInvites)
            .set({ tokenHash: hashToken(token), expiresAt })
            .where(eq(kitchenInvites.id, existing.id));
        } else {
          await tx.insert(kitchenInvites).values({
            clientId,
            kitchenId: membership.kitchenId,
            createdBy: userId,
            tokenHash: hashToken(token),
            expiresAt,
          });
        }
        return { token, expiresAt: expiresAt.toISOString() };
      });
    },

    async previewInvite(userId: string, token: string, now = new Date()): Promise<InvitePreviewDto> {
      const invite = await findUsableInvite(db, userId, token, now, false);
      const members = await memberRows(db, invite.kitchenId);
      const inviter = members.find((member) => member.userId === invite.createdBy);
      return {
        kitchenName: invite.kitchenName,
        inviterName: inviter?.name ?? (await displayName(db, invite.createdBy)),
        memberCount: members.length,
        recipeCount: await recipeCount(db, invite.kitchenId),
        expiresAt: invite.expiresAt.toISOString(),
      };
    },

    /** Joins the kitchen of an invite. Joining again with the same link is a no-op. */
    async join(userId: string, token: string, now = new Date()): Promise<HouseholdDto> {
      return db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const invite = await findUsableInvite(tx, userId, token, now, true);
        const membership = await findMembership(tx, userId);
        if (membership?.kitchenId === invite.kitchenId) {
          return loadHousehold(tx, userId, membership);
        }
        if (membership) {
          throw new HouseholdError(
            "ALREADY_IN_KITCHEN",
            "You are already in a kitchen. Leave it before you join another.",
          );
        }
        await tx
          .select({ id: kitchens.id })
          .from(kitchens)
          .where(eq(kitchens.id, invite.kitchenId))
          .for("update");
        await tx
          .insert(kitchenMembers)
          .values({ kitchenId: invite.kitchenId, userId, role: "member" });
        await tx
          .update(kitchenInvites)
          .set({ usedAt: now, usedBy: userId })
          .where(eq(kitchenInvites.id, invite.id));
        return loadHousehold(tx, userId, { kitchenId: invite.kitchenId, role: "member" });
      });
    },

    async leave(userId: string): Promise<void> {
      await db.transaction(async (tx) => {
        const result = await handOverKitchen(tx, userId);
        if (!result) throw notInKitchen();
      });
    },

    async removeMember(userId: string, memberId: string): Promise<HouseholdDto> {
      return db.transaction(async (tx) => {
        const membership = await findMembership(tx, userId);
        if (!membership) throw notInKitchen();
        await lockKitchen(tx, membership.kitchenId);
        if (membership.role !== "owner") {
          throw new HouseholdError("OWNER_ONLY", "Only the kitchen's owner can remove people.");
        }
        if (memberId === userId) {
          throw new HouseholdError("MEMBER_NOT_FOUND", "To leave your own kitchen, use Leave kitchen.");
        }
        const removed = await tx
          .delete(kitchenMembers)
          .where(
            and(
              eq(kitchenMembers.kitchenId, membership.kitchenId),
              eq(kitchenMembers.userId, memberId),
            ),
          )
          .returning({ id: kitchenMembers.id });
        if (removed.length === 0) {
          throw new HouseholdError("MEMBER_NOT_FOUND", "That person is not in your kitchen.");
        }
        return loadHousehold(tx, userId, membership);
      });
    },
  };
}

export type HouseholdRepository = ReturnType<typeof createHouseholdRepository>;

/**
 * Takes a person out of their kitchen and keeps the kitchen alive for the
 * others. An owner hands the kitchen to the longest-standing member. The last
 * person out deletes the kitchen. Returns null when they were in no kitchen.
 *
 * Account deletion calls this inside its transaction, before it deletes the
 * user row. A trigger on `kitchen_members` (migration 0004) does the same for
 * a plain user delete, so a kitchen never stays without an owner.
 */
export async function handOverKitchen(
  tx: BiteIqTransaction,
  userId: string,
): Promise<{ kitchenId: string; outcome: "left" | "handed_over" | "deleted" } | null> {
  const found = await findMembership(tx, userId);
  if (!found) return null;
  const { kitchenId } = found;
  await lockKitchen(tx, kitchenId);
  // Read again under the lock: the role may have changed while we waited.
  const membership = await findMembership(tx, userId);
  if (!membership) return null;

  const [next] = await tx
    .select({ id: kitchenMembers.id })
    .from(kitchenMembers)
    .where(and(eq(kitchenMembers.kitchenId, kitchenId), sql`${kitchenMembers.userId} <> ${userId}`))
    .orderBy(asc(kitchenMembers.joinedAt), asc(kitchenMembers.id))
    .limit(1);
  if (!next) {
    await tx.delete(kitchens).where(eq(kitchens.id, kitchenId));
    return { kitchenId, outcome: "deleted" };
  }

  if (membership.role === "owner") {
    // One owner at a time: step down first, then promote.
    await tx
      .update(kitchenMembers)
      .set({ role: "member" })
      .where(eq(kitchenMembers.userId, userId));
    await tx.update(kitchenMembers).set({ role: "owner" }).where(eq(kitchenMembers.id, next.id));
  }
  await tx.delete(kitchenMembers).where(eq(kitchenMembers.userId, userId));
  return { kitchenId, outcome: membership.role === "owner" ? "handed_over" : "left" };
}

/** The kitchen this person is in, if any. */
export async function findMembership(executor: Executor, userId: string): Promise<Membership | null> {
  const [row] = await executor
    .select({ kitchenId: kitchenMembers.kitchenId, role: kitchenMembers.role })
    .from(kitchenMembers)
    .where(eq(kitchenMembers.userId, userId))
    .limit(1);
  return row ? { kitchenId: row.kitchenId, role: row.role as KitchenRole } : null;
}

/** The name people chose in onboarding, or the account name. */
export async function displayName(executor: Executor, userId: string): Promise<string> {
  const result = await executor.execute<{ name: string }>(sql`
    select coalesce(p.display_name, u.name) as name
    from "user" u left join user_profiles p on p.user_id = u.id
    where u.id = ${userId}
  `);
  return result.rows[0]?.name ?? "Someone";
}

async function loadHousehold(
  executor: Executor,
  userId: string,
  membership: Membership,
): Promise<HouseholdDto> {
  const [kitchen] = await executor
    .select({ id: kitchens.id, name: kitchens.name })
    .from(kitchens)
    .where(eq(kitchens.id, membership.kitchenId));
  const members = await memberRows(executor, membership.kitchenId);
  const openPots = await executor.execute<{ count: string }>(sql`
    select count(*)::text as count
    from pots p
    where p.kitchen_id = ${membership.kitchenId}
      and p.created_at > now() - make_interval(hours => ${OPEN_POT_HOURS})
      and p.cooked_grams > coalesce(
        (select sum(e.consumed_grams) from food_entries e where e.pot_id = p.id), 0)
  `);
  const me = members.find((member) => member.userId === userId);
  return {
    id: kitchen!.id,
    name: kitchen!.name,
    role: me?.role ?? membership.role,
    members: members.map((member) => ({ ...member, isYou: member.userId === userId })),
    recipeCount: await recipeCount(executor, membership.kitchenId),
    openPotCount: Number(openPots.rows[0]?.count ?? 0),
  };
}

async function memberRows(executor: Executor, kitchenId: string) {
  const result = await executor.execute<{
    user_id: string;
    name: string;
    role: KitchenRole;
    joined_at: Date | string;
  }>(sql`
    select m.user_id, coalesce(p.display_name, u.name) as name, m.role, m.joined_at
    from kitchen_members m
    join "user" u on u.id = m.user_id
    left join user_profiles p on p.user_id = m.user_id
    where m.kitchen_id = ${kitchenId}
    order by (m.role = 'owner') desc, m.joined_at, m.id
  `);
  return result.rows.map((row) => ({
    userId: row.user_id,
    name: row.name,
    role: row.role,
    joinedAt: new Date(row.joined_at).toISOString(),
  }));
}

async function recipeCount(executor: Executor, kitchenId: string): Promise<number> {
  const result = await executor.execute<{ count: string }>(sql`
    select count(*)::text as count from recipes r
    where r.user_id in (select user_id from kitchen_members where kitchen_id = ${kitchenId})
  `);
  return Number(result.rows[0]?.count ?? 0);
}

async function findUsableInvite(
  executor: Executor,
  userId: string,
  token: string,
  now: Date,
  lock: boolean,
) {
  const query = executor
    .select({
      id: kitchenInvites.id,
      kitchenId: kitchenInvites.kitchenId,
      createdBy: kitchenInvites.createdBy,
      expiresAt: kitchenInvites.expiresAt,
      usedAt: kitchenInvites.usedAt,
      usedBy: kitchenInvites.usedBy,
      kitchenName: kitchens.name,
    })
    .from(kitchenInvites)
    .innerJoin(kitchens, eq(kitchens.id, kitchenInvites.kitchenId))
    .where(eq(kitchenInvites.tokenHash, hashToken(token)))
    .limit(1);
  const [invite] = lock ? await query.for("update", { of: kitchenInvites }) : await query;
  if (!invite) {
    throw new HouseholdError("INVITE_NOT_FOUND", "That invite link is not valid. Ask for a new one.");
  }
  if (invite.createdBy === userId) {
    throw new HouseholdError("OWN_INVITE", "This is your own invite. Send the link to the person you cook with.");
  }
  if (invite.usedAt && invite.usedBy !== userId) {
    throw new HouseholdError("INVITE_USED", "That invite link was already used. Ask for a new one.");
  }
  if (!invite.usedAt && invite.expiresAt.getTime() <= now.getTime()) {
    throw new HouseholdError("INVITE_EXPIRED", "That invite link expired. Ask for a new one.");
  }
  return invite;
}

async function lockUser(tx: BiteIqTransaction, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`kitchen-user:${userId}`}))`);
}

async function lockKitchen(tx: BiteIqTransaction, kitchenId: string): Promise<void> {
  await tx.select({ id: kitchens.id }).from(kitchens).where(eq(kitchens.id, kitchenId)).for("update");
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function notInKitchen(): HouseholdError {
  return new HouseholdError("NOT_IN_KITCHEN", "You are not in a kitchen.");
}
