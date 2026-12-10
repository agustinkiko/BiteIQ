# BiteIQ API

Base URL: `EXPO_PUBLIC_API_URL`, normally `http://127.0.0.1:4000/api` for a
web client on the same machine. The mobile client sends the Better Auth session
cookie from secure storage. All JSON request bodies are limited to 64 KiB.

## Conventions

Protected routes require an authenticated private account. A missing or expired
session returns:

```json
{"error":{"code":"AUTH_REQUIRED","message":"Sign in to continue."}}
```

Validation failures return HTTP `400` with `INVALID_INPUT`; a body over 64 KiB
returns HTTP `413` with the same code. Route handlers return
`{"error":{"code":"…","message":"…"}}` for normalized errors.

Fastify assigns each request a request ID. It is recorded in the structured
`request completed` log with route, status, duration, and authenticated user ID
when present. The current API does not promise a request-ID response header, so
operators correlate an incident with server logs rather than asking clients to
depend on a header.

Stable server error codes are `AUTH_REQUIRED`, `INVALID_INPUT`,
`FOOD_NOT_FOUND`, `DIARY_ENTRY_NOT_FOUND`,
`NUTRITION_PROVIDER_UNAVAILABLE`, `DATABASE_UNAVAILABLE`, `OFFLINE`, and
`INTERNAL_ERROR`. The food search warning uses
`NUTRITION_PROVIDER_UNAVAILABLE` inside a successful response. Clients should
branch on codes, not on message text.

Examples use an operator-created session cookie. Do not put a password, USDA
key, or production cookie in a command history.

## JSON response schemas and examples

All UUIDs are strings. Decimal values are serialized as strings so clients do
not lose precision. Timestamps are ISO-8601 UTC strings. The schemas below use
`null` only where the server can return it.

### Profile

```json
{
  "profile": {
    "userId": "uuid",
    "displayName": "string",
    "dateOfBirth": "YYYY-MM-DD",
    "biologicalSex": "male | female | unspecified",
    "heightCm": "decimal string",
    "countryCode": "two-letter uppercase string",
    "timezone": "IANA timezone string",
    "languageCode": "string",
    "measurementSystem": "metric | imperial",
    "createdAt": "ISO-8601 timestamp",
    "updatedAt": "ISO-8601 timestamp"
  }
}
```

Concrete success example:

```json
{"profile":{"userId":"11111111-1111-4111-8111-111111111111","displayName":"Private User","dateOfBirth":"1996-06-15","biologicalSex":"unspecified","heightCm":"170.00","countryCode":"PH","timezone":"Asia/Manila","languageCode":"en","measurementSystem":"metric","createdAt":"2026-09-08T00:00:00.000Z","updatedAt":"2026-09-08T00:00:00.000Z"}}
```

`GET /api/me` may instead return `{"profile":null}`.

### Goal input, calculation, and stored goal

The request schema for calculate is:

```json
{
  "goalType": "lose | maintain | gain",
  "startingWeightKg": "positive JSON number",
  "currentWeightKg": "positive JSON number",
  "targetWeightKg": "positive JSON number",
  "weeklyRateKg": "JSON number from -5 through 5",
  "activityLevel": "sedentary | lightly_active | moderately_active | very_active | extremely_active",
  "plannedExerciseInActivity": "boolean",
  "targetMode": "percentage | grams",
  "macros": {"protein":"non-negative JSON number","carbohydrate":"non-negative JSON number","fat":"non-negative JSON number"},
  "manualCalorieTargetKcal": "optional positive JSON number"
}
```

For `targetMode: "percentage"`, macro values must total 100. `PUT /api/goals`
adds `confirmedWarnings`, an array of `EXTREME_RATE` and/or
`LOW_CALORIE_TARGET` values returned by the calculation.

`POST /api/goals/calculate` returns this `CalculatedGoal` schema:

```json
{
  "calculation": {
    "equation": "mifflin_st_jeor",
    "equationInputs": {"biologicalSex":"male | female | unspecified","weightKg":"number","heightCm":"number","age":"number","activityLevel":"enum","timezone":"string","calculationDate":"ISO-8601 timestamp"},
    "bmrKcal":"decimal string","activityMultiplier":"decimal string","tdeeKcal":"decimal string","calorieAdjustmentKcal":"decimal string","calorieTargetKcal":"decimal string",
    "proteinTargetG":"decimal string","carbohydrateTargetG":"decimal string","fatTargetG":"decimal string",
    "isManualCalorieTarget":"boolean","warnings":["EXTREME_RATE | LOW_CALORIE_TARGET"]
  }
}
```

Concrete calculation success:

```json
{"calculation":{"equation":"mifflin_st_jeor","equationInputs":{"biologicalSex":"unspecified","weightKg":70,"heightCm":170,"age":30,"activityLevel":"moderately_active","timezone":"Asia/Manila","calculationDate":"2026-09-08T00:00:00.000Z"},"bmrKcal":"1452.500","activityMultiplier":"1.550","tdeeKcal":"2251.375","calorieAdjustmentKcal":"0.000","calorieTargetKcal":"2251.375","proteinTargetG":"168.853","carbohydrateTargetG":"225.138","fatTargetG":"75.046","isManualCalorieTarget":false,"warnings":[]}}
```

`GET /api/goals` and `PUT /api/goals` use `{"goal": Goal | null}`. Stored
`Goal` has this field-level schema (request-only `confirmedWarnings` is absent):

```json
{
  "goal": {
    "id":"uuid","userId":"uuid","goalType":"lose | maintain | gain",
    "startingWeightKg":"decimal string","currentWeightKg":"decimal string","targetWeightKg":"decimal string","weeklyRateKg":"decimal string | null",
    "activityLevel":"sedentary | lightly_active | moderately_active | very_active | extremely_active","plannedExerciseInActivity":"boolean",
    "equation":"mifflin_st_jeor","equationInputs":"object",
    "bmrKcal":"decimal string","activityMultiplier":"decimal string","tdeeKcal":"decimal string","calorieAdjustmentKcal":"decimal string","calorieTargetKcal":"decimal string",
    "proteinTargetG":"decimal string","carbohydrateTargetG":"decimal string","fatTargetG":"decimal string",
    "targetMode":"percentage | grams","isManualCalorieTarget":"boolean","warnings":["EXTREME_RATE | LOW_CALORIE_TARGET"],
    "createdAt":"ISO-8601 timestamp","updatedAt":"ISO-8601 timestamp"
  }
}
```

Example:

```json
{"goal":{"id":"22222222-2222-4222-8222-222222222222","userId":"11111111-1111-4111-8111-111111111111","goalType":"maintain","startingWeightKg":"70.000","currentWeightKg":"70.000","targetWeightKg":"70.000","weeklyRateKg":"0.000","activityLevel":"moderately_active","plannedExerciseInActivity":false,"equation":"mifflin_st_jeor","equationInputs":{"targetMode":"percentage","macros":{"protein":30,"carbohydrate":40,"fat":30}},"bmrKcal":"1452.500","activityMultiplier":"1.550","tdeeKcal":"2251.375","calorieAdjustmentKcal":"0.000","calorieTargetKcal":"2251.375","proteinTargetG":"168.853","carbohydrateTargetG":"225.138","fatTargetG":"75.046","targetMode":"percentage","isManualCalorieTarget":false,"warnings":[],"createdAt":"2026-09-08T00:00:00.000Z","updatedAt":"2026-09-08T00:00:00.000Z"}}
```

### Canonical food and warnings

`CanonicalFood` is returned by search and detail:

```json
{
  "id":"uuid","name":"string","normalizedName":"string","brand":"string | null","description":"string | null","category":"string | null","countryCode":"string | null","languageCode":"string | null","foodType":"string","preparationState":"string | null","ingredientsText":"string | null","dataQuality":"string","verified":"boolean",
  "source":{"provider":"string","externalId":"string","datasetType":"string | null","providerUpdatedAt":"ISO-8601 timestamp | null","importedAt":"ISO-8601 timestamp","verificationState":"verified_authoritative | verified_manufacturer | community | user_created | unverified","attribution":"string | null","licenseCategory":"string | null"} | null,
  "calories":"decimal string | null","nutrients":{"nutrientName":{"amount":"decimal string","unit":"string"}},"basisQuantity":"decimal string | null","basisUnit":"g | ml | null",
  "servings":[{"id":"uuid","name":"string","quantity":"decimal string","unit":"serving | g | ml","gramWeight":"decimal string | null","milliliterVolume":"decimal string | null","isDefault":"boolean","source":"string","sourceServingId":"string | null"}],
  "createdAt":"ISO-8601 timestamp","updatedAt":"ISO-8601 timestamp"
}
```

Concrete food-search success, including a recoverable provider warning:

```json
{"foods":[{"id":"33333333-3333-4333-8333-333333333333","name":"Chicken, cooked","normalizedName":"chicken, cooked","brand":null,"description":"Chicken, cooked","category":null,"countryCode":null,"languageCode":null,"foodType":"whole_food","preparationState":"cooked","ingredientsText":null,"dataQuality":"verified_authoritative","verified":true,"source":{"provider":"usda","externalId":"171077","datasetType":"Foundation","providerUpdatedAt":null,"importedAt":"2026-09-08T00:00:00.000Z","verificationState":"verified_authoritative","attribution":"USDA FoodData Central","licenseCategory":null},"calories":"165.000000","nutrients":{"protein":{"amount":"31.000000","unit":"g"}},"basisQuantity":"100.0000","basisUnit":"g","servings":[{"id":"44444444-4444-4444-8444-444444444444","name":"100 g","quantity":"100.0000","unit":"g","gramWeight":"100.0000","milliliterVolume":null,"isDefault":true,"source":"usda","sourceServingId":"100g"}],"createdAt":"2026-09-08T00:00:00.000Z","updatedAt":"2026-09-08T00:00:00.000Z"}],"warnings":[{"code":"NUTRITION_PROVIDER_UNAVAILABLE","provider":"usda","message":"The nutrition database is unavailable. Try again."}]}
```

`warnings` is always an array. A successful local-only search uses `[]`.

### Diary day, entries, and summary

Every diary read or mutation returns `{"diary": DiaryDay}`:

```json
{
  "diary": {
    "localDate":"YYYY-MM-DD",
    "entries":[{
      "id":"uuid","clientId":"uuid","userId":"uuid","kind":"food | quick_add","mealType":"breakfast | lunch | dinner | snack","foodId":"uuid | null","foodNameSnapshot":"string","brandSnapshot":"string | null",
      "sourceSnapshot":{"provider":"string | null","externalId":"string | null","datasetType":"string | null","providerUpdatedAt":"ISO-8601 timestamp | null","importedAt":"ISO-8601 timestamp | null","verificationState":"string | null","attribution":"string | null","licenseCategory":"string | null"},
      "servingSnapshot":{"id":"uuid","name":"string","quantity":"decimal string","unit":"serving | g | ml","gramWeight":"decimal string | null","milliliterVolume":"decimal string | null","isDefault":"boolean","source":"string","sourceServingId":"string | null"},
      "quantity":"decimal string","consumedGrams":"decimal string | null","consumedMilliliters":"decimal string | null","calorieSnapshot":"decimal string","nutrientSnapshot":{"nutrientName":{"amount":"decimal string","unit":"string"}},"consumedAt":"ISO-8601 timestamp","createdAt":"ISO-8601 timestamp","updatedAt":"ISO-8601 timestamp"
    }],
    "summary":{"calorieTotal":"decimal string","nutrientTotals":{"nutrientName":{"amount":"decimal string","unit":"string"}},"goalSnapshot":"object"}
  }
}
```

An entry with `"kind":"quick_add"` is a typed-in calorie estimate. Its
`foodId`, `servingSnapshot`, `consumedGrams` and `consumedMilliliters` are
`null`, and its `nutrientSnapshot` holds only the macros the person entered.

Concrete diary success:

```json
{"diary":{"localDate":"2026-09-08","entries":[{"id":"55555555-5555-4555-8555-555555555555","clientId":"66666666-6666-4666-8666-666666666666","userId":"11111111-1111-4111-8111-111111111111","mealType":"lunch","foodId":"33333333-3333-4333-8333-333333333333","foodNameSnapshot":"Chicken, cooked","brandSnapshot":null,"sourceSnapshot":{"provider":"usda","externalId":"171077","datasetType":"Foundation","providerUpdatedAt":null,"importedAt":"2026-09-08T00:00:00.000Z","verificationState":"verified_authoritative","attribution":"USDA FoodData Central","licenseCategory":null},"servingSnapshot":{"id":"44444444-4444-4444-8444-444444444444","name":"100 g","quantity":"100.0000","unit":"g","gramWeight":"100.0000","milliliterVolume":null,"isDefault":true,"source":"usda","sourceServingId":"100g"},"quantity":"1.0000","consumedGrams":"100.0000","consumedMilliliters":null,"calorieSnapshot":"165.000000","nutrientSnapshot":{"protein":{"amount":"31.000000","unit":"g"}},"consumedAt":"2026-09-08T04:00:00.000Z","createdAt":"2026-09-08T04:00:01.000Z","updatedAt":"2026-09-08T04:00:01.000Z"}],"summary":{"calorieTotal":"165.000000","nutrientTotals":{"protein":{"amount":"31.000000","unit":"g"}},"goalSnapshot":{"calorieTargetKcal":"2251.375"}}}}
```

## Health

### `GET /api/health/live`

Authentication: none. Request: none. Success: `200 {"status":"ok"}`.
Validation and authorization responses do not apply.

```sh
curl http://127.0.0.1:4000/api/health/live
```

### `GET /api/health/ready`

Authentication: none. Request: none. Success: `200 {"status":"ready"}` only
after PostgreSQL accepts `SELECT 1`. It does not depend on USDA availability.
On database failure, it returns `503 DATABASE_UNAVAILABLE`. Validation and
authorization responses do not apply.

```sh
curl http://127.0.0.1:4000/api/health/ready
```

## Authentication

Accounts come from the operator command `account:create`, from sign-up
when the server sets `SIGN_UP=open`, or from Google sign-in. These are the
supported product authentication endpoints: `GET /api/auth/sign-in-methods`,
`POST /api/auth/sign-up/email`, `POST /api/auth/sign-in/email`,
`GET /api/auth/session`, `POST /api/auth/sign-out`, and, when the server has
SMTP settings, the email endpoints below.

### `ALL /api/auth/*` internal passthrough

Fastify forwards every method and path below `/api/auth/*` to Better Auth,
passing method, headers, and JSON body through and relaying status, body, and
cookies. This is an implementation bridge, not a commitment that every Better
Auth endpoint is supported, stable, or safe for product use. Only the
endpoints listed above are part of the OpenBowl product contract.

### `GET /api/auth/sign-in-methods`

Authentication: none. Success: `200 {"google": boolean, "signUp": "open" | "closed", "email": boolean}`.
`email` is true when the server can send email. The app shows only what works.

### `POST /api/auth/sign-up/email`

Authentication: none. Request: JSON `{ "name": "…", "email": "…", "password": "…", "callbackURL": "<app origin>/" }`.
Passwords need 12 to 128 characters.

- `SIGN_UP` closed (the default): `403 {"code":"SIGN_UP_DISABLED","message":"This server is private. Ask the person who runs it for an account."}`.
- Open, no SMTP: `200` with a session cookie. A taken address gets `422`.
- Open, with SMTP: `200 {"token": null, "user": …}` and no session. The server
  emails a confirmation link that works for 24 hours. A taken address gets the
  same answer and no email, so the route does not reveal who has an account.

### Email endpoints (SMTP set)

- `GET /api/auth/verify-email?token=…&callbackURL=…`: the confirmation link.
  It marks the address confirmed, signs the person in, and redirects to
  `callbackURL`. A bad or expired token redirects with `?error=INVALID_TOKEN`
  or `?error=TOKEN_EXPIRED`.
- `POST /api/auth/send-verification-email` `{ "email", "callbackURL" }`: sends
  the link again.
- `POST /api/auth/request-password-reset` `{ "email", "redirectTo": "<app origin>/?reset=1" }`:
  always `200`; an existing account gets a link that works for 1 hour. Without
  SMTP: `400 RESET_PASSWORD_DISABLED`.
- `GET /api/auth/reset-password/:token?callbackURL=…`: the reset link. It
  redirects to `callbackURL` with `&token=…`, or with `&error=INVALID_TOKEN`.
- `POST /api/auth/reset-password` `{ "token", "newPassword" }`: sets the
  password and ends every session of that account.

With SMTP set, a password account must confirm its address before it can sign
in: `POST /api/auth/sign-in/email` answers `403 EMAIL_NOT_VERIFIED` and sends a
new link. These routes share the sign-in rate limit of 10 requests a minute per IP address.

### `POST /api/auth/sign-in/email`

Authentication: none. Request: JSON `{ "email": "…", "password": "…" }`.
Success: Better Auth `200`, session data, and a session `Set-Cookie` header.
Malformed credentials receive Better Auth validation responses; invalid
credentials receive `401 {"code":"INVALID_EMAIL_OR_PASSWORD","message":"Invalid email or password"}`.
There is no authenticated-user authorization response.

```sh
curl -i -X POST http://127.0.0.1:4000/api/auth/sign-in/email \
  -H 'content-type: application/json' \
  -d '{"email":"operator-supplied@example.test","password":"enter-interactively-in-client"}'
```

### `GET /api/auth/session`

Authentication: optional session cookie. Request: none. Success: Better Auth
`200` session/user data when the cookie is valid. Invalid or absent sessions
return Better Auth's unauthenticated session response; validation does not
apply, and protected application routes—not this session lookup—return
`401 AUTH_REQUIRED`.

```sh
curl http://127.0.0.1:4000/api/auth/session \
  -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```

### `POST /api/auth/sign-out`

Authentication: session cookie. Request: no application JSON schema. Success:
Better Auth `200` and an expired session cookie. Invalid inputs use Better Auth
validation; an absent/invalid session follows Better Auth's auth response.

```sh
curl -i -X POST http://127.0.0.1:4000/api/auth/sign-out \
  -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```

The Expo client uses email sign-in, session lookup, and sign-out. It does not
depend on undocumented passthrough endpoints.

## Profile and goals

All routes in this section require a session cookie. In examples, replace the
cookie value with an operator-supplied session cookie.

### `GET /api/me`

Request: none. Success: `200 {"profile": Profile | null}`. Validation: none.
Unauthenticated: `401 AUTH_REQUIRED`.

```sh
curl http://127.0.0.1:4000/api/me -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```

### `PATCH /api/me`

Request: one or more profile fields plus optional `confirmedWarnings`:
`displayName` (1–200 characters), `dateOfBirth` (`YYYY-MM-DD`),
`biologicalSex` (`male`, `female`, or `unspecified`), positive `heightCm`,
two-letter uppercase `countryCode`, IANA `timezone`, `languageCode`, and
`measurementSystem` (`metric` or `imperial`). Success:
`200 {"profile": Profile}`. Invalid or future birth dates and unconfirmed
recalculation warnings return `400 INVALID_INPUT`; warning responses include
`error.warnings`. Unauthenticated: `401 AUTH_REQUIRED`.

```sh
curl -X PATCH http://127.0.0.1:4000/api/me \
  -H 'content-type: application/json' -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE' \
  -d '{"displayName":"Private User","dateOfBirth":"1996-06-15","biologicalSex":"unspecified","heightCm":170,"countryCode":"PH","timezone":"Asia/Manila","languageCode":"en","measurementSystem":"metric","confirmedWarnings":[]}'
```

### `GET /api/goals`

Request: none. Success: `200 {"goal": Goal | null}`. Validation: none.
Unauthenticated: `401 AUTH_REQUIRED`.

```sh
curl http://127.0.0.1:4000/api/goals -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```

### `POST /api/goals/calculate`

Request: Goal input: `goalType` (`lose`, `maintain`, `gain`), positive
`startingWeightKg`, `currentWeightKg`, `targetWeightKg`, `weeklyRateKg` in
`-5..5`, `activityLevel`, `plannedExerciseInActivity`, `targetMode`
(`percentage` or `grams`), macro values, and optional positive
`manualCalorieTargetKcal`. Percentage macros must total 100 and rate direction
must match the goal. Success: `200 {"calculation": CalculatedGoal}`. A profile
is required; bad input or no profile gives `400 INVALID_INPUT`.
Unauthenticated: `401 AUTH_REQUIRED`.

```sh
curl -X POST http://127.0.0.1:4000/api/goals/calculate \
  -H 'content-type: application/json' -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE' \
  -d '{"goalType":"maintain","startingWeightKg":70,"currentWeightKg":70,"targetWeightKg":70,"weeklyRateKg":0,"activityLevel":"moderately_active","plannedExerciseInActivity":false,"targetMode":"percentage","macros":{"protein":30,"carbohydrate":40,"fat":30}}'
```

### `PUT /api/goals`

Request: the calculation input plus `confirmedWarnings`, an array containing
every warning returned for this calculation. Success: `200 {"goal": Goal}`.
Bad input or omitted required warning confirmation gives `400 INVALID_INPUT`;
unauthenticated gives `401 AUTH_REQUIRED`.

```sh
curl -X PUT http://127.0.0.1:4000/api/goals \
  -H 'content-type: application/json' -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE' \
  -d '{"goalType":"maintain","startingWeightKg":70,"currentWeightKg":70,"targetWeightKg":70,"weeklyRateKg":0,"activityLevel":"moderately_active","plannedExerciseInActivity":false,"targetMode":"percentage","macros":{"protein":30,"carbohydrate":40,"fat":30},"confirmedWarnings":[]}'
```

## Foods

### `GET /api/foods/search?q=&limit=`

Authentication: required. Request query: optional `q` up to 200 characters and
optional integer `limit` from 1 to 50 (default 20); unknown fields are rejected.
Success: `200 {"foods":[CanonicalFood],"warnings":[…]}`. A query shorter than
three characters returns only that user's recent foods. Longer queries search
local canonical data first and request USDA only when local results do not fill
the limit. An unavailable provider is a successful response with a safe
warning, not an HTTP failure. Invalid query values return `400 INVALID_INPUT`;
unauthenticated returns `401 AUTH_REQUIRED`.

```sh
curl 'http://127.0.0.1:4000/api/foods/search?q=chicken&limit=20' \
  -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```

### `GET /api/foods/:id`

Authentication: required. Request path: canonical food UUID. Success:
`200 {"food": CanonicalFood}` with servings, nutrients, and source
provenance. Invalid UUID: `400 INVALID_INPUT`. A missing or disabled food:
`404 FOOD_NOT_FOUND`. Unauthenticated: `401 AUTH_REQUIRED`.

```sh
curl http://127.0.0.1:4000/api/foods/OPERATOR_SUPPLIED_FOOD_UUID \
  -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```

### `GET /api/foods/usual?mealType=&limit=`

Authentication: required. Request query: `mealType` (`breakfast`, `lunch`,
`dinner`, `snack`) and optional integer `limit` from 1 to 20 (default 8).
Success: `200 {"usual":[UsedFoodPortion],"recent":[UsedFoodPortion]}`.
`usual` holds the foods this user logged at least twice in that meal, most
often first. `recent` holds the other foods they logged lately, in any meal.
Each item is `{"food": CanonicalFood, "servingId", "servingName", "quantity",
"calories", "consumedGrams", "consumedMilliliters", "useCount",
"lastUsedAt"}` with the amount logged last time. Pass `food.id`, `servingId`
and `quantity` to `POST /api/diary/:date/entries` to log it again. Invalid
query values return `400 INVALID_INPUT`.

```sh
curl 'http://127.0.0.1:4000/api/foods/usual?mealType=dinner' \
  -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```

### `GET /api/foods/cooking-fats`

Authentication: required. Success: `200 {"fats":[…],"warnings":[…]}`. Each
fat is `{"key", "label", "detail", "food": CanonicalFood, "servingId",
"servingName", "quantity", "calories", "consumedGrams",
"consumedMilliliters"}`. The fats are olive oil (1 tsp, 1 tbsp) and butter
(5 g), read from the nutrition provider once and then stored. Log one as its
own entry with `POST /api/diary/:date/entries`. When the provider is down and
the food is not stored yet, the fat is left out and `warnings` has one item.

```sh
curl http://127.0.0.1:4000/api/foods/cooking-fats \
  -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```

## Diary

Diary dates use `YYYY-MM-DD`; the server derives persisted ownership and local
day from the authenticated profile timezone and `consumedAt`, not from a user
ID in the request.

### `GET /api/diary/:date`

Authentication: required. Request path: a valid date from 1900-01-01 through
2100-12-31. Success: `200 {"diary": DiaryDay}`. Invalid dates return
`400 INVALID_INPUT`; unauthenticated returns `401 AUTH_REQUIRED`.

```sh
curl http://127.0.0.1:4000/api/diary/2026-09-08 \
  -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```

### `POST /api/diary/:date/entries`

Authentication: required. Request path: a valid date. Body:
`clientId`, `foodId`, and `servingId` UUIDs; a positive decimal `quantity`;
`mealType` (`breakfast`, `lunch`, `dinner`, `snack`); and ISO-8601 UTC-offset
`consumedAt`. Success: `200 {"diary": DiaryDay}`. `clientId` is idempotent per
authenticated user. Invalid body/date returns `400 INVALID_INPUT`; an unknown
food or serving returns `404 FOOD_NOT_FOUND`; unauthenticated returns
`401 AUTH_REQUIRED`.

```sh
curl -X POST http://127.0.0.1:4000/api/diary/2026-09-08/entries \
  -H 'content-type: application/json' -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE' \
  -d '{"clientId":"OPERATOR_SUPPLIED_UUID","foodId":"OPERATOR_SUPPLIED_FOOD_UUID","servingId":"OPERATOR_SUPPLIED_SERVING_UUID","quantity":"1.0000","mealType":"lunch","consumedAt":"2026-09-08T04:00:00.000Z"}'
```

### `PATCH /api/diary/entries/:id`

Authentication: required. Request path: entry UUID. Body: `foodId`,
`servingId`, `quantity`, `mealType`, and `consumedAt` using the same schema as
create, without `clientId`. Success: `200 {"diary": DiaryDay}`. Invalid input
returns `400 INVALID_INPUT`; unknown food/serving returns `404 FOOD_NOT_FOUND`;
missing or other-user entries return the neutral `404 DIARY_ENTRY_NOT_FOUND`;
unauthenticated returns `401 AUTH_REQUIRED`.

```sh
curl -X PATCH http://127.0.0.1:4000/api/diary/entries/OPERATOR_SUPPLIED_ENTRY_UUID \
  -H 'content-type: application/json' -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE' \
  -d '{"foodId":"OPERATOR_SUPPLIED_FOOD_UUID","servingId":"OPERATOR_SUPPLIED_SERVING_UUID","quantity":"2.0000","mealType":"dinner","consumedAt":"2026-09-08T11:00:00.000Z"}'
```

### `DELETE /api/diary/entries/:id`

Authentication: required. Request path: entry UUID. Request body: none.
Success: `200 {"diary": DiaryDay}`. Invalid UUID returns `400 INVALID_INPUT`;
missing or other-user entries return `404 DIARY_ENTRY_NOT_FOUND`;
unauthenticated returns `401 AUTH_REQUIRED`.

```sh
curl -X DELETE http://127.0.0.1:4000/api/diary/entries/OPERATOR_SUPPLIED_ENTRY_UUID \
  -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```

### `POST /api/diary/:date/quick-add`

Authentication: required. Body: `clientId` UUID, a number `calories` above 0
and up to 20000, `mealType`, ISO-8601 UTC-offset `consumedAt`, and optional
`name` (1 to 80 characters), `proteinGrams`, `carbohydrateGrams` and
`fatGrams` (numbers from 0 to 2000). Success: `200 {"diary": DiaryDay}` with a
new `quick_add` entry. `clientId` is idempotent per authenticated user. Invalid
input returns `400 INVALID_INPUT`.

```sh
curl -X POST http://127.0.0.1:4000/api/diary/2026-09-08/quick-add \
  -H 'content-type: application/json' -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE' \
  -d '{"clientId":"OPERATOR_SUPPLIED_UUID","calories":350,"mealType":"dinner","consumedAt":"2026-09-08T04:00:00.000Z"}'
```

### `PATCH /api/diary/quick-add/:id`

Authentication: required. Request path: entry UUID. Body: the quick add
fields without `clientId`. The entry becomes a quick add with those values.
Success: `200 {"diary": DiaryDay}`. Missing or other-user entries return
`404 DIARY_ENTRY_NOT_FOUND`.

```sh
curl -X PATCH http://127.0.0.1:4000/api/diary/quick-add/OPERATOR_SUPPLIED_ENTRY_UUID \
  -H 'content-type: application/json' -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE' \
  -d '{"calories":500,"mealType":"lunch","consumedAt":"2026-09-08T04:00:00.000Z"}'
```

### `POST /api/diary/:date/copy`

Authentication: required. Request path: the day to copy onto. Body: `clientId`
UUID, `fromDate` (the day to copy from), optional `mealType` to copy one meal,
and `consumedAt`, which must fall on the path date in the profile timezone.
Success: `200 {"diary": DiaryDay, "copied": number}`. Entries are copied as
they were logged, in the same meals. A repeat with the same `clientId` copies
nothing and returns `"copied":0`. `fromDate` equal to the path date, or a
`consumedAt` on another day, returns `400 INVALID_INPUT`.

```sh
curl -X POST http://127.0.0.1:4000/api/diary/2026-09-09/copy \
  -H 'content-type: application/json' -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE' \
  -d '{"clientId":"OPERATOR_SUPPLIED_UUID","fromDate":"2026-09-08","mealType":"dinner","consumedAt":"2026-09-09T04:00:00.000Z"}'
```

### `GET /api/diary/:date/previous-meals`

Authentication: required. Success: `200 {"meals":[…]}`. For each meal type,
the list names the latest day before the path date that has entries in that
meal: `{"mealType", "localDate", "entryCount", "calorieTotal", "names"}`. A
meal with no earlier entries is left out.

```sh
curl http://127.0.0.1:4000/api/diary/2026-09-09/previous-meals \
  -H 'cookie: OPERATOR_SUPPLIED_SESSION_COOKIE'
```
