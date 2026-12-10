import { useState } from "react";

import { accountRepository, exportFileName } from "@/repositories/accountRepository";
import { saveJsonFile } from "@/services/download";

export type ExportState =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "saved" }
  | { kind: "failed" };

/** Fetches `GET /api/me/export` and saves it as one JSON file. */
export function useExportData() {
  const [state, setState] = useState<ExportState>({ kind: "idle" });

  async function start() {
    if (state.kind === "working") return;
    setState({ kind: "working" });
    try {
      const file = await accountRepository.exportData();
      saveJsonFile(exportFileName(file), file);
      setState({ kind: "saved" });
    } catch {
      setState({ kind: "failed" });
    }
  }

  return { state, start };
}

export const EXPORT_SAVED_MESSAGE = "File ready. Check your downloads.";
export const EXPORT_FAILED_MESSAGE = "Could not export your data. Check your connection and try again.";
