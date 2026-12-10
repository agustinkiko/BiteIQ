import { Platform } from "react-native";

/** True where `saveJsonFile` can hand the person a file: the web app only, for now. */
export const canSaveFiles = Platform.OS === "web";

/** Starts a browser download of `value` as pretty JSON. */
export function saveJsonFile(fileName: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Some browsers read the blob after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
