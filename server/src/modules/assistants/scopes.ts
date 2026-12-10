import { z } from "zod";

/** What an assistant may do. The order is the order of the M3 switches. */
export const ASSISTANT_SCOPES = [
  "diary:read",
  "meals:write",
  "goals:write",
  "weight:read",
] as const;

export type AssistantScope = (typeof ASSISTANT_SCOPES)[number];

export const assistantScopeSchema = z.enum(ASSISTANT_SCOPES);

/** M3 starts with reading and logging on, goals and weight off. */
export const DEFAULT_ALLOWED_SCOPES: readonly AssistantScope[] = [
  "diary:read",
  "meals:write",
];

export const SCOPE_LABELS: Record<AssistantScope, string> = {
  "diary:read": "read your diary and trends",
  "meals:write": "add and edit meals",
  "goals:write": "change your goals",
  "weight:read": "read your weight",
};

export function isAssistantScope(value: string): value is AssistantScope {
  return (ASSISTANT_SCOPES as readonly string[]).includes(value);
}

/** Known scopes from a space-separated OAuth `scope` string, in canonical order. */
export function parseScopeString(value: string | undefined): AssistantScope[] {
  const asked = new Set((value ?? "").split(" ").filter(Boolean));
  return ASSISTANT_SCOPES.filter((scope) => asked.has(scope));
}

export function sortScopes(scopes: Iterable<string>): AssistantScope[] {
  const wanted = new Set(scopes);
  return ASSISTANT_SCOPES.filter((scope) => wanted.has(scope));
}

export function intersectScopes(
  a: readonly string[],
  b: readonly string[],
): AssistantScope[] {
  const other = new Set(b);
  return sortScopes(a.filter((scope) => other.has(scope)));
}
