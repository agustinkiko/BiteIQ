# Run OpenBowl locally without Postgres

`scripts/dev/local-stack.sh` runs the database, the API and the web build
on this machine. The database is PGlite, a Postgres that runs inside Node,
so you need no Postgres, Docker or sudo.

Each stack uses a slot from 0 to 7. A slot sets three ports, so several
worktrees can run a stack at the same time.

| Slot | Database | API | Web |
|---|---|---|---|
| N | 55432 + N | 4100 + N | 4600 + N |

Print the ports for a slot with `OPENBOWL_SLOT=N scripts/dev/local-stack.sh ports`.

## Start a stack

Run each command from the repo root. Set `OPENBOWL_SLOT` the same way in
every one.

1. Install PGlite once per worktree:
   `OPENBOWL_SLOT=1 scripts/dev/local-stack.sh install`
2. Start the database. It keeps running, so start it in the background:
   `OPENBOWL_SLOT=1 scripts/dev/local-stack.sh db`
3. Create the tables: `OPENBOWL_SLOT=1 scripts/dev/local-stack.sh migrate`
4. Start the API in the background: `OPENBOWL_SLOT=1 scripts/dev/local-stack.sh api`
5. Make an account with the password `dev-password-123`:
   `OPENBOWL_SLOT=1 scripts/dev/local-stack.sh account jo@example.test "Jo Rivera"`
6. Build the web app: `OPENBOWL_SLOT=1 scripts/dev/local-stack.sh web-build`
7. Serve it in the background: `OPENBOWL_SLOT=1 scripts/dev/local-stack.sh web`

Open `http://127.0.0.1:4601` for slot 1 and sign in.

The account script accepts only `@example.test` addresses. Never point the
stack at a real database.

## Run the server integration tests

`OPENBOWL_SLOT=2 scripts/dev/local-stack.sh test-integration` migrates the
slot's database and runs `npm run test:integration` against it.

The tests empty every table. Use a different slot from the one that serves
the web app, or migrate and make the account again after the tests.

Two tests fail on PGlite and pass on real Postgres:

- `diary repository > reads entries and their summary from one repeatable snapshot`
- `shared Fastify application > mounts authenticated goals, foods, and diary routes with health routes`

## Limits of PGlite

- **One session for all connections.** Two API requests at the same moment
  break each other's prepared statements, with errors such as
  `portal "" does not exist` or empty results. `serve-web.cjs` sends API
  requests one at a time for this reason. Call the API through the web port,
  not the API port, when a script sends requests in parallel.
- **No snapshot isolation between connections.** A transaction held open on
  one connection while another connection queries can hang.
- **Memory only.** Stopping the database loses all data. After a restart,
  run `migrate`, make the account again and restart the API.

## Sign-up and email

The API starts closed and without email, like a server that sets nothing.
To try sign-up, confirmation and password reset, start a local SMTP sink
that keeps every message in a file and sends nothing:

```sh
cd server && npx tsx tests/support/smtp-sink.ts 2537 ../.artifacts/mail.jsonl
```

Then start the API with sign-up open and email pointed at the sink:

```sh
SIGN_UP=open SMTP_HOST=127.0.0.1 SMTP_PORT=2537 SMTP_SECURE=false \
  MAIL_FROM="OpenBowl <no-reply@example.test>" \
  OPENBOWL_SLOT=1 scripts/dev/local-stack.sh api
```

Each line of the file is one message with its decoded text, so a script
can open the confirmation or reset link in a browser.

## Food search

The stack has no USDA key, so search returns only the development foods:
"Chicken Test Food", "White Rice Test Food", "Broccoli Test Food",
"Olive Oil Test Food" and "Butter Test Food".

## Drive the app in a browser

The scripts do not install a browser. Playwright with a Chromium build works
when these variables point at an install:

- `PLAYWRIGHT_BROWSERS_PATH`: the folder that holds the Chromium build.
- `LD_LIBRARY_PATH`: the folder of system libraries that Chromium needs, if
  the machine lacks them.

Use a 390 by 844 viewport to match the Penpot boards.
