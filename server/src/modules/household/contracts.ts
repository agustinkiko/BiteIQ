import { z } from "zod";

export const createKitchenSchema = z
  .object({
    clientId: z.string().uuid(),
    name: z.string().trim().min(1).max(60).optional(),
  })
  .strict();

export const createInviteSchema = z.object({ clientId: z.string().uuid() }).strict();

/** The token from an invite link. It travels in a body, never in a URL the server logs. */
export const inviteTokenSchema = z
  .object({ token: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/u, "That invite link is not valid.") })
  .strict();

export const memberParamsSchema = z.object({ userId: z.string().uuid() }).strict();

export type CreateKitchenInput = z.infer<typeof createKitchenSchema>;

export type KitchenRole = "owner" | "member";

export interface KitchenMemberDto {
  userId: string;
  name: string;
  role: KitchenRole;
  joinedAt: string;
  isYou: boolean;
}

export interface HouseholdDto {
  id: string;
  name: string;
  role: KitchenRole;
  members: KitchenMemberDto[];
  recipeCount: number;
  openPotCount: number;
}

export interface CreatedInviteDto {
  /** Shown once. The server keeps only its hash. */
  token: string;
  expiresAt: string;
}

/** What the person who opens an invite link sees before they join. */
export interface InvitePreviewDto {
  kitchenName: string;
  inviterName: string;
  memberCount: number;
  recipeCount: number;
  expiresAt: string;
}

export const DEFAULT_KITCHEN_NAME = "Our kitchen";
export const INVITE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
/** A pot counts as cooking, and shows on Today, for this long after it is saved. */
export const OPEN_POT_HOURS = 48;
