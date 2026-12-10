import { getTableName, is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";

import * as schema from "../../src/db/schema/index.js";

/**
 * Every table that points at a person, with the columns that do: `user_id`
 * and any other foreign key to `user` (for example `created_by`).
 */
export const tablesPointingAtUser: { name: string; columns: string[] }[] = Object.values(schema)
  .filter((value): value is PgTable => is(value, PgTable))
  .map((table) => {
    const config = getTableConfig(table);
    const columns = new Set(config.columns.filter((column) => column.name === "user_id").map((column) => column.name));
    for (const foreignKey of config.foreignKeys) {
      const reference = foreignKey.reference();
      if (reference.foreignTable === schema.user) {
        for (const column of reference.columns) columns.add(column.name);
      }
    }
    return { name: getTableName(table), columns: [...columns].sort() };
  })
  .filter((table) => table.columns.length > 0)
  .sort((a, b) => a.name.localeCompare(b.name));
