import { getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { exportSections, tablesNotExported } from "../../src/modules/account/exportSections.js";
import { tablesPointingAtUser } from "./userTables.js";

const tablesWithUserId = tablesPointingAtUser.map((table) => table.name);

const exported = exportSections.flatMap((section) => section.tables.map(getTableName));
const skipped = tablesNotExported.map((entry) => getTableName(entry.table));

describe("export coverage", () => {
  it("finds the person's tables in the schema", () => {
    expect(tablesWithUserId).toContain("diary_days");
    expect(tablesWithUserId).toContain("session");
    expect(tablesWithUserId).toContain("kitchen_invites");
  });

  it.each(tablesWithUserId)("puts %s in an export section or the not-exported list", (table) => {
    expect([...exported, ...skipped]).toContain(table);
  });

  it("never both exports and skips a table", () => {
    expect(exported.filter((table) => skipped.includes(table))).toEqual([]);
  });

  it("gives a reason for every table it does not export", () => {
    for (const entry of tablesNotExported) {
      expect(entry.reason.length).toBeGreaterThan(20);
    }
  });

  it("names every section once", () => {
    const names = exportSections.map((section) => section.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
