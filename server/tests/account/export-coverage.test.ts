import { getTableName, is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import * as schema from "../../src/db/schema/index.js";
import { exportSections, tablesNotExported } from "../../src/modules/account/exportSections.js";

const tablesWithUserId = Object.values(schema)
  .filter((value): value is PgTable => is(value, PgTable))
  .filter((table) => getTableConfig(table).columns.some((column) => column.name === "user_id"))
  .map(getTableName)
  .sort();

const exported = exportSections.flatMap((section) => section.tables.map(getTableName));
const skipped = tablesNotExported.map((entry) => getTableName(entry.table));

describe("export coverage", () => {
  it("finds the person's tables in the schema", () => {
    expect(tablesWithUserId).toContain("diary_days");
    expect(tablesWithUserId).toContain("session");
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
