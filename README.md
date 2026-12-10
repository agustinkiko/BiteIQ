# BiteIQ

BiteIQ is a private, self-hosted food diary for exactly two independent private people. Each person has an isolated account, profile, goal, and diary. The current foundation slice is an Expo client backed by Fastify and PostgreSQL. It supports private email/password sign-in, profile and goal persistence, canonical food search, and server-owned diary APIs. See [the API reference](docs/API.md) and [nutrition-data policy](docs/NUTRITION_DATA.md).

The server diary, limited offline new-entry queue, sign-out, and account-owned cache cleanup are implemented. The [2026-09-19 end-to-end report](dogfood-output/2026-09-19/report.md) records 315 automated tests, real browser flows, 30 live USDA source comparisons, and API/database-restart persistence. This run used the native API with Docker PostgreSQL because the development API container's dependency installation failed. Device, container startup, live K3s, and restore acceptance remain separate gates.

AI capture, barcode, label, voice, fasting, subscriptions, planning, and the legacy bundled-food path are development previews only. They are not supported production flows.

## Prerequisites

- Node.js 22
- npm
- Docker Desktop with Compose
- Expo Go for a device run, or a browser for Expo web
- `kubectl` only for private K3s deployment and recovery work

## Local setup

1. Install dependencies.

   ```sh
   npm install
   npm --prefix server install
   ```

2. Copy `.env.example` to a private `.env`. Generate a unique `AUTH_SECRET` of at least 32 characters for production. Set `EXPO_PUBLIC_API_URL` to the API base with `/api`; a phone must use the operator's LAN address, not `localhost`.

3. Start local PostgreSQL and the development API.

   ```sh
   docker compose -f deploy/compose.yaml up -d
   ```

4. Apply migrations.

   ```sh
   set -a
   source .env
   set +a
   npm --prefix server run db:migrate
   ```

5. Create each private account from an interactive terminal. The command prompts twice for a password and refuses password command-line arguments.

   ```sh
   set -a
   source .env
   set +a
   npm --prefix server run account:create -- --email operator-supplied@example.test --name 'Private User'
   ```

   Reset a password—and revoke active sessions—with:

   ```sh
   set -a
   source .env
   set +a
   npm --prefix server run account:reset-password -- --email operator-supplied@example.test
   ```

6. Start Expo in another terminal.

   ```sh
   set -a
   source .env
   set +a
   npm start
   ```

## Checks and builds

Health proves only the API process and PostgreSQL dependency:

```sh
curl http://127.0.0.1:4000/api/health/live
curl http://127.0.0.1:4000/api/health/ready
```

Run the client checks:

```sh
npm run test:client
npm run typecheck
npm run lint
npx expo export --platform web
```

Run the server checks. Integration tests use the guarded local test database and must not point at personal or live data:

```sh
npm --prefix server test
npm --prefix server run test:integration
npm --prefix server run typecheck
npm --prefix server run lint
npm --prefix server run build
```

Build the production API image:

```sh
docker build -f server/Dockerfile -t biteiq-api:verify .
```

See the [latest end-to-end evidence](dogfood-output/2026-09-19/report.md), [feature coverage and missing work](docs/e2e-feature-matrix.md), and [earlier implementation checklist](docs/IMPLEMENTATION_CHECKLIST.md). Passing the supported diary workflow does not complete the full original specification.

## Private K3s and recovery

`deploy/k8s/base` defines the private API, migration Job, PostgreSQL StatefulSet and ClusterIP services. `deploy/k8s/example` is a private LAN/VPN example with `biteiq.home.arpa` and Traefik TLS redirect. PostgreSQL has no Ingress.

Before deployment, create the separately managed `biteiq-secrets` Secret from `deploy/k8s/base/secret.example.yaml`, set image tags in both example Kustomizations, and create the TLS Secret. Use the migration-first release sequence in [K3s operations](docs/OPERATIONS.md). The manifests render locally, but no live K3s deployment is recorded.

Backups are PostgreSQL custom-format dumps with SHA-256 verification and encrypted private storage. Restore first into a disposable PostgreSQL instance; only then take the API offline, take a fresh backup, and run the explicit `pg_restore --clean --if-exists` recovery command. [K3s operations](docs/OPERATIONS.md) has the exact safe commands and recovery scale-up step. A copied dump is not a verified backup.

## Security boundary

Sign-up is closed unless the server sets `SIGN_UP=open`. Operator commands can always create accounts and reset passwords. Protected routes derive ownership from the session and return neutral not-found responses for another user's diary entry.

### Who can create an account

`SIGN_UP` decides. It is `closed` when unset.

- `closed`: nobody can sign up in the app. Make accounts with `npm --prefix server run account:create`. Google sign-in lets in only the addresses in `GOOGLE_ALLOWED_EMAILS`.
- `open`: anyone can create an account with email and a password, or with Google.

Turn on email before you open sign-up. Without email, anyone can take any address, and nobody can reset a forgotten password.

### Email

Email is off until `SMTP_HOST` and `MAIL_FROM` are set. Optional: `SMTP_PORT` (587 by default), `SMTP_USER` with `SMTP_PASSWORD`, and `SMTP_SECURE` (`true` on port 465 by default, otherwise `false`, which upgrades with STARTTLS when the mail server offers it). Links point at `APP_URL`.

With email on, a new password account must confirm its address before it can sign in, and "Forgot password?" sends a reset link. Without email, the app says the server cannot send email, and the operator resets passwords with `npm --prefix server run account:reset-password`. Accounts made by `account:create` count as confirmed.

### Google sign-in

Google sign-in is off until the server has `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. While `SIGN_UP` is closed it also needs `GOOGLE_ALLOWED_EMAILS`. The server refuses to start if only some of them are set.

1. In the Google Cloud console, create an OAuth client of type "Web application". Add `<APP_URL>/api/auth/callback/google` as an authorized redirect URI.
2. Set the client ID and secret. While sign-up is closed, list the addresses that may sign in, separated by commas.
3. Restart the API. The login screen then shows "Continue with Google".

While sign-up is closed, only a listed address that Google reports as verified can create an account or sign in with Google. With `SIGN_UP=open`, any address that Google reports as verified can. Removing an address stops its next Google sign-in; it does not end a session that is already open. An account that was created with a password cannot be opened with Google, and the server refuses requests to link a Google account to one. Google sign-in works in the web app only; the Android app does not show the button.

Keep `AUTH_SECRET`, `DATABASE_URL`, `USDA_FDC_API_KEY`, `GOOGLE_CLIENT_SECRET`, `SMTP_PASSWORD`, cookies, and passwords out of Git, Expo public variables, browser bundles, screenshots, and logs. The historical source includes development-only code outside the foundation path; a source scan alone is not secret-boundary proof.

## Contributing

Before your first pull request can be merged, you must agree to the [Contributor License Agreement](CLA.md). You keep your copyright. The agreement lets the project owner use your contribution in closed-source parts of the service and offer the code under other licenses, including ones that are not open source. To agree, add your row to [CLA-SIGNATURES.md](CLA-SIGNATURES.md) in that pull request.

## License

Copyright (C) 2026 Jerico Agustin

This project is free software under the [GNU Affero General Public License, version 3](LICENSE) (`AGPL-3.0-only`). You may use it, change it, and host it. If you distribute it, changed or not, you must provide its source code under the same license. If you run a changed version for other people over a network, you must offer them the source code of your version. It comes with no warranty.
