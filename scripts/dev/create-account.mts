// Makes a local account with the password "dev-password-123".
// Use example.test addresses only.
import { loadConfig } from "../../server/src/config.ts";
import { createDb } from "../../server/src/db/client.ts";
import { createPrivateAccount } from "../../server/src/scripts/account-create.ts";

const [email = "jo@example.test", name = "Jo Rivera"] = process.argv.slice(2);
if (!email.endsWith("@example.test")) {
  throw new Error("Use an @example.test address for local accounts.");
}
const config = loadConfig(process.env);
const db = createDb(config.databaseUrl);
const user = await createPrivateAccount(db, config, { email, name }, "dev-password-123");
console.log(`created ${email} (${user.id})`);
process.exit(0);
