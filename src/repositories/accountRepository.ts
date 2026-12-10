import { apiRequest } from "@/api/client";

/** The file from `GET /api/me/export`. Sections stay opaque: the app only saves them. */
export type AccountExport = {
  format: "openbowl-export";
  formatVersion: number;
  exportedAt: string;
  sections: Record<string, unknown>;
};

/** A food database the server searches, from `GET /api/foods/sources`. */
export type FoodSource = {
  id: string;
  name: string;
  attribution: string;
  /** True for the development foods, which are test data and not real nutrition. */
  testData: boolean;
};

export const accountRepository = {
  exportData(): Promise<AccountExport> {
    return apiRequest<AccountExport>("/me/export");
  },

  /** `confirmation` is "DELETE" or the account's email; the server checks it again. */
  async deleteAccount(confirmation: string): Promise<void> {
    await apiRequest<void>("/me", { method: "DELETE", body: JSON.stringify({ confirmation }) });
  },

  async foodSources(): Promise<FoodSource[]> {
    const response = await apiRequest<{ sources: FoodSource[] }>("/foods/sources");
    return response.sources;
  }
};

export function exportFileName(file: Pick<AccountExport, "exportedAt">): string {
  return `openbowl-export-${file.exportedAt.slice(0, 10)}.json`;
}
