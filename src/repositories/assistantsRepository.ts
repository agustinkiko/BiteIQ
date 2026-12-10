import { apiRequest } from "@/api/client";

/** What an assistant may do. The order is the order of the switches on Assistants. */
export const ASSISTANT_SCOPES = ["diary:read", "meals:write", "goals:write", "weight:read"] as const;

export type AssistantScope = (typeof ASSISTANT_SCOPES)[number];

export const scopeCopy: Record<AssistantScope, { mine: string; yours: string; detail: string }> = {
  "diary:read": { mine: "Read my diary and trends", yours: "Read your diary and trends", detail: "Meals, totals, weekly averages" },
  "meals:write": { mine: "Add and edit meals", yours: "Add and edit meals", detail: "Every change is marked and can be undone" },
  "goals:write": { mine: "Change my goals", yours: "Change your goals", detail: "Your daily calorie target" },
  "weight:read": { mine: "Read my weight", yours: "Read your weight", detail: "Weigh-ins and trend" }
};

export type AssistantConnection = {
  id: string;
  name: string;
  scopes: AssistantScope[];
  lastUsedAt: string | null;
  createdAt: string;
};

export type AssistantsOverview = {
  mcpUrl: string;
  allowedScopes: AssistantScope[];
  connections: AssistantConnection[];
};

export type AssistantActivity = {
  id: string;
  assistantName: string | null;
  tool: string;
  outcome: "read" | "changed" | "refused";
  summary: string;
  detail: string | null;
  missingScope: AssistantScope | null;
  createdAt: string;
  undoneAt: string | null;
  allowedAt: string | null;
  canUndo: boolean;
};

export type ApprovalRequest = {
  id: string;
  clientName: string;
  redirectHost: string;
  requestedScopes: AssistantScope[];
  allowedScopes: AssistantScope[];
  expiresAt: string;
};

export const assistantsRepository = {
  overview(): Promise<AssistantsOverview> {
    return apiRequest<AssistantsOverview>("/assistants");
  },

  async setAccess(allowedScopes: AssistantScope[]): Promise<AssistantScope[]> {
    const response = await apiRequest<{ allowedScopes: AssistantScope[] }>("/assistants/access", {
      method: "PUT",
      body: JSON.stringify({ allowedScopes })
    });
    return response.allowedScopes;
  },

  async remove(connectionId: string): Promise<void> {
    await apiRequest(`/assistants/connections/${encodeURIComponent(connectionId)}`, { method: "DELETE" });
  },

  async activity(): Promise<AssistantActivity[]> {
    const response = await apiRequest<{ activity: AssistantActivity[] }>("/assistants/activity");
    return response.activity;
  },

  async undo(activityId: string): Promise<AssistantActivity> {
    const response = await apiRequest<{ activity: AssistantActivity }>(
      `/assistants/activity/${encodeURIComponent(activityId)}/undo`,
      { method: "POST" }
    );
    return response.activity;
  },

  async allow(activityId: string): Promise<AssistantActivity> {
    const response = await apiRequest<{ activity: AssistantActivity }>(
      `/assistants/activity/${encodeURIComponent(activityId)}/allow`,
      { method: "POST" }
    );
    return response.activity;
  },

  approvalRequest(requestId: string): Promise<{ request: ApprovalRequest; signedInAs: string }> {
    return apiRequest<{ request: ApprovalRequest; signedInAs: string }>(`/oauth/requests/${encodeURIComponent(requestId)}`);
  },

  /** The answer goes back to the assistant: the server returns where to send the browser. */
  async decide(
    requestId: string,
    decision: { decision: "approve"; scopes: AssistantScope[] } | { decision: "deny" }
  ): Promise<string> {
    const response = await apiRequest<{ redirectTo: string }>(
      `/oauth/requests/${encodeURIComponent(requestId)}/decision`,
      { method: "POST", body: JSON.stringify(decision) }
    );
    return response.redirectTo;
  }
};
