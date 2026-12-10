# Backend support for each Penpot flow

This page lists every step and button in the Penpot flows. For each one
it names the server route that supports it, or the build phase that adds
the route. The flow maps in Penpot show the same status on each step.

Checked on 2026-12-10 against `server/src/app.ts` and
`server/src/modules/*/routes.ts`.

To list the routes again, run this command in `server/`:

```sh
grep -rnoE "app\.(get|post|put|patch|delete|all)\(\s*\"[^\"]+" src --include=*.ts
```

## What the words mean

- **Live** means the server on `main` has the route today.
- **Phase N** means the route does not exist yet. Phase N of
  [the build plan](PENPOT_BUILD_PLAN.md) adds it.
- **Later** means no phase plans it yet.
- **App only** means the step needs no server route.

## What the server has today

| Area | Routes |
|---|---|
| Sign in | `/api/auth/*` (email and password, Google for allowed addresses), `GET /api/auth/sign-in-methods` |
| Sign up | `POST /api/auth/sign-up/email` answers 403. Accounts are made with a server script. |
| Profile | `GET /api/me`, `PATCH /api/me` |
| Account data | `GET /api/me/export`, `DELETE /api/me` |
| Goals | `GET /api/goals`, `POST /api/goals/calculate`, `PUT /api/goals` |
| Diary | `GET /api/diary/:date`, `POST /api/diary/:date/entries`, `PATCH /api/diary/entries/:id`, `DELETE /api/diary/entries/:id` |
| Quick add | `POST /api/diary/:date/quick-add`, `PATCH /api/diary/quick-add/:id` |
| Copy | `POST /api/diary/:date/copy`, `GET /api/diary/:date/previous-meals` |
| Foods | `GET /api/foods/search`, `GET /api/foods/:id`, `GET /api/foods/usual`, `GET /api/foods/cooking-fats`, `GET /api/foods/sources`, `GET /api/foods/barcode/:code` |
| Household | `GET /api/household`, `POST /api/household`, `POST /api/household/invites`, `POST /api/household/invites/preview`, `POST /api/household/join`, `POST /api/household/leave`, `DELETE /api/household/members/:userId` |
| Recipes | `GET /api/recipes`, `POST /api/recipes`, `GET /api/recipes/:id`, `DELETE /api/recipes/:id` |
| Pots | `GET /api/pots`, `POST /api/pots`, `GET /api/pots/:id`, `POST /api/pots/:id/dismiss` |
| Recipe and pot entries | `POST /api/diary/:date/recipe-portions`, `POST /api/diary/:date/pot-shares`, `PATCH /api/diary/portions/:id` |
| Weigh-ins | `GET /api/weigh-ins?from=&to=`, `POST /api/weigh-ins`, `PATCH /api/weigh-ins/:id`, `DELETE /api/weigh-ins/:id`, `GET /api/weight/trend?from=&to=` |
| Weekly check-in | `GET /api/check-ins/current`, `POST /api/check-ins/current`, `PUT /api/goals/adaptive` |
| AI for photos | `GET /api/ai/settings`, `PUT /api/ai/settings`, `POST /api/ai/test`, `PUT /api/ai/usual-portions` |
| Photos | `POST /api/photos/read`, `POST /api/photos/words`, `GET /api/photos/:id/thumbnail`, `DELETE /api/photos/:id` |

The live web build hides every unfinished feature. `deploy/web.Dockerfile`
sets `EXPO_PUBLIC_ENABLE_PREVIEWS=false`, so no live button calls a
route that does not exist.

## Flow 1: Get started

| Step or button | Board | Server | Status |
|---|---|---|---|
| Welcome, **I already have an account** | F1.1, B1 | None | App only |
| **Create account** | F1.1, B1 | Opens F1.2. Sign-up route answers 403. | Phase 10 |
| **Continue with Google** for a new person | F1.2 | Google sign-in works only for allowed addresses | Phase 10 |
| **Create account** with email and password | F1.2 | Sign-up route answers 403 | Phase 10 |
| **Open email app**, **Resend link** | F1.3 | No email sending | Phase 10 |
| About you | F1.4 | `PATCH /api/me` | Live |
| Your goal, pace chips | F1.5 | `POST /api/goals/calculate` | Live |
| Activity, workouts choice, **Calculate my target** | F1.6 | `POST /api/goals/calculate` | Live |
| Steep pace check, **Use 0.75 kg a week**, **Keep 1 kg a week** | F1.6b | `LOW_CALORIE_TARGET` warning (target under 1,200 kcal), confirmed on `PUT /api/goals` | Live |
| **Save my target** | F1.7 | `PUT /api/goals` | Live |
| "This gets smarter" note | F1.7 | `GET /api/check-ins/current` | Live |
| **Join kitchen & start** | F1.8 | `POST /api/household/invites/preview`, then `POST /api/household/join` | Live |
| **Start a new kitchen** | F1.8 | `POST /api/household` | Live |

## Flow 2: Sign in and recovery

| Step or button | Board | Server | Status |
|---|---|---|---|
| **Sign in** | C1 | `/api/auth/sign-in/email` | Live |
| **Continue with Google** | C1 | `/api/auth/*`, allowed addresses only | Live |
| **Forgot password?** | C1 | No email sending | Phase 10 |
| **New here? Create an account** | C1 | Sign-up route answers 403 | Phase 10 |
| **Change server**, **Connect to my server** | C1, M1 | The server address is fixed in the build | Phase 10 |
| "On this phone", "OpenBowl hosted" | M1 | None | Later |

## Flow 3: Log food by search

| Step or button | Board | Server | Status |
|---|---|---|---|
| **Log food** | E1 | Opens the search | Live |
| Search field | B3 | `GET /api/foods/search` | Live |
| Portion, **Add to dinner** | B4 | `POST /api/diary/:date/entries` | Live |
| "Your usual dinners", 1-tap **+**, "Recent" | B3 | `GET /api/foods/usual`, then `POST /api/diary/:date/entries` | Live |
| "After a few days" tip | E1 | None | App only |
| "Cooked with?" chips | B4 | `GET /api/foods/cooking-fats`. The fat is a second diary entry. | Live |
| **Quick add** | B3, E1, E2 | `POST /api/diary/:date/quick-add`. The entry has `kind: "quick_add"`. | Live |
| **Quick add** from a photo | P3, P7, P8, P9 | `POST /api/diary/:date/quick-add` | Live |
| **Create it as a recipe**, **Recipes** | E2, B3 | `GET /api/recipes`, `POST /api/recipes`, then `POST /api/diary/:date/recipe-portions` | Live |
| Search is down, **Try search again** | E4 | `GET /api/foods/usual` still answers | Live |
| Offline queue, "Not synced" | E3 | `clientId` on create makes a retry safe, for a food and for a quick add | Live |
| "Shared pots update when you reconnect" note | E3 | `GET /api/pots`. A pot share is never queued offline. | Live |
| **Barcode** | B3, P10 | `GET /api/foods/barcode/:code` looks the code up in Open Food Facts once, then serves it from the foods table | Live |
| **Repeat Monday's** | B2 | `GET /api/diary/:date/previous-meals`, then `POST /api/diary/:date/copy` with `mealType` | Live |

A search with fewer than 3 letters returns the foods you logged most
recently. The app does not use this. It reads `GET /api/foods/usual`,
which also returns the amount you last logged.

## Flow 4: Household and shared pots

| Step or button | Board | Server | Status |
|---|---|---|---|
| Household, members | H1 | `GET /api/household` | Live |
| **Invite someone** | H1 | `POST /api/household/invites`. The link works once and for 7 days. The server keeps only a hash of it. | Live |
| Remove a member (owner only), **Leave kitchen** | H1 | `DELETE /api/household/members/:userId`, `POST /api/household/leave` | Live |
| Open an invite link, **Join** | H1 | `POST /api/household/invites/preview`, `POST /api/household/join` | Live |
| **Save pot & tell Mia** | H2 | `POST /api/pots` | Live |
| Pot card, **Add my 300 g** | H3 | `GET /api/pots`, then `POST /api/diary/:date/pot-shares` | Live |
| **Not tonight** | H3 | `POST /api/pots/:id/dismiss` | Live |
| **Add to dinner** from a pot, grams, bowls or % of pot | H4 | `GET /api/pots/:id`, `POST /api/diary/:date/pot-shares` | Live |

Others see each share as grams only. A share cannot take more than is
left in the pot.

## Flow 5: Recipes

Penpot has no recipe boards. The app follows the flow map.

| Step or button | Board | Server | Status |
|---|---|---|---|
| Recipe list | Not designed | `GET /api/recipes` | Live |
| New recipe: name, ingredients, servings and weight | Not designed | `GET /api/foods/search`, `POST /api/recipes` | Live |
| Log a portion | Not designed | `GET /api/recipes/:id`, `POST /api/diary/:date/recipe-portions` | Live |
| Cook it as a shared pot | H2 | `POST /api/pots` | Live |
| Edit a recipe | Not designed | None | Later |

## Flow 6: Weekly check-in

| Step or button | Board | Server | Status |
|---|---|---|---|
| Weigh-in, **Log weight** | Progress | `POST /api/weigh-ins` with `clientId`. A second weight for a day replaces it. | Live |
| Edit, delete a weigh-in | Not designed | `PATCH /api/weigh-ins/:id`, `DELETE /api/weigh-ins/:id` | Live |
| Progress tab: chart, recent weigh-ins | Tab bar | `GET /api/weight/trend`, `GET /api/weigh-ins` | Live |
| Trend weight, burn estimate | B5 | `GET /api/check-ins/current` | Live |
| Not enough data | B5 | `estimate.missing` on `GET /api/check-ins/current` | Live |
| **Accept**, **Keep 2,100** | B5 | `POST /api/check-ins/current`. Accept saves the target in the same step. | Live |
| "Adaptive" switch | C4 | `PUT /api/goals/adaptive` | Live |
| Weekly check-in row | C4 | Opens B5 | Live |
| Check-in card on Today | Not designed | `due` on `GET /api/check-ins/current` | Live |

How the numbers are made:

- **Trend weight** moves 10% of the way to each day's scale weight. Days
  without a weigh-in use a straight line between the weigh-ins around them.
- **Burn estimate** = average daily intake − trend change × 7,700 kcal per
  kg ÷ days. It reads the last 28 days and needs 10 days with food logged
  and 2 weigh-ins at least 10 days apart. The measured burn is held within
  30% of the formula burn (and 1,200 to 5,000 kcal), then averaged half and
  half with the formula burn.
- **Suggested target** = burn + the goal's pace × 7,700 ÷ 7. It moves at
  most 150 kcal a week, never goes under 1,200 kcal and is rounded to 5.
- **Due** means Adaptive is on and this week, which starts Monday in the
  profile's timezone, has no answer yet.
- **First weigh-in.** Saving a goal logs its current weight for today when
  it differs from the latest weigh-in, so onboarding gives the first one.
  Migration 0005 gives each existing goal one, dated the day it was made.
  Weigh-ins keep the goal's current weight equal to the latest one.

## Flow 7: Diary and edits

| Step or button | Board | Server | Status |
|---|---|---|---|
| Week strip, day total, meals | C2 | `GET /api/diary/:date` | Live |
| **+** on a meal | C2 | Opens Flow 3 | Live |
| Edit amount, move to another meal | Not designed | `PATCH /api/diary/entries/:id` | Live |
| Delete | Not designed | `DELETE /api/diary/entries/:id` | Live |
| Undo a delete | Not designed | The app adds the entry again | Live |
| Copy a day | C2 (copy icon) | `POST /api/diary/:date/copy` | Live |
| Edit or delete a quick add | Not designed | `PATCH /api/diary/quick-add/:id`, `DELETE /api/diary/entries/:id` | Live |
| Nutrition | C3 | Totals come from the diary day | Live |
| "Shared pot" badge, edit or delete a share | C2 | `PATCH /api/diary/portions/:id`, `DELETE /api/diary/entries/:id`. The grams go back to the pot. | Live |
| Copy a day with a pot share | C2 | `POST /api/diary/:date/copy`. The copy takes nothing from the pot. | Live |

## Flow 8: Account and data

| Step or button | Board | Server | Status |
|---|---|---|---|
| Goals: target, goal, pace, macros | C4 | `GET /api/goals`, `PUT /api/goals` | Live |
| Units | C5 | `PATCH /api/me` | Live |
| **Sign out** | C5 | `/api/auth/sign-out` | Live |
| Household | C5 | `GET /api/household` | Live |
| Food sources | C5 | Read only: `GET /api/foods/sources` for the database, plus the kitchen's recipes. No settings route. | Live |
| **Export my data**, File ready | C5 | `GET /api/me/export`: one JSON file, 10 a minute | Live |
| **Delete account**, Confirm | C5 | `DELETE /api/me` with DELETE or the email, 10 a minute. It deletes right away, so the app has no "Scheduled" step. A kitchen passes to the member who joined first. | Live |
| AI for photos | C5, M2 | `GET /api/ai/settings`, `PUT /api/ai/settings`, `POST /api/ai/test`. The key is encrypted and never returned. | Live |
| Assistants | C5, M3 | No MCP endpoint | Phase 9 |
| Manage plan, billing | Flow map only | None | Later |

## Flow 9: Log food by photo

| Step or button | Board | Server | Status |
|---|---|---|---|
| **Snap** in the tab bar | All main tabs | `GET /api/ai/settings` picks the camera or P9 | Live |
| Camera, **Add words**, modes | P2 | `POST /api/photos/read` with the shrunk photo and the words | Live |
| Reading your plate, **Cancel** | P3 | `POST /api/photos/read`. Errors: 409 `AI_NOT_SET_UP`, 502 `AI_PROVIDER_FAILED`, 429 `RATE_LIMITED`. | Live |
| Check it, **Add to lunch**, cooking fat question | P4 | `POST /api/diary/:date/entries`, one per food, with `captureMethod` and `photoId`. The fat is its own entry. | Live |
| **Retake photo** | P4 | `DELETE /api/photos/:id` | Live |
| Fix an item, **Update** | P5 | `GET /api/foods/search` for other foods | Live |
| Logged, **Undo** | P6 | `DELETE /api/diary/entries/:id` for each food | Live |
| "Noted: your rice is usually 180 g" | P6 | `PUT /api/ai/usual-portions` | Live |
| Photo thumbnail on Today | P6 | `GET /api/photos/:id/thumbnail` | Live |
| Not sure, **Tell me in words** | P7 | `POST /api/photos/words` | Live |
| Offline photos | P8 | The app keeps up to 5 photos, then `POST /api/photos/read` with the same `clientId` | Live |
| No AI on this server | P9 | `GET /api/ai/settings` | Live |
| Barcode | P10 | `GET /api/foods/barcode/:code`. 404 `BARCODE_NOT_FOUND` when Open Food Facts does not know it. | Live |
| **Scan the label** | P10 | `POST /api/photos/read` with `kind: "label"` makes a new food | Live |

Phase 8 supports any AI provider with your own key: OpenRouter,
Anthropic, OpenAI, or an OpenAI-compatible server such as Ollama. The
model gets the shrunk photo with location removed, the meal name, the
person's words and usual portions, and nothing else.

## Flow 10: Assistants (MCP)

| Step or button | Board | Server | Status |
|---|---|---|---|
| MCP address, access switches, **Remove** | M3 | No MCP endpoint | Phase 9 |
| **Approve**, **Deny** | M4 | No sign-in approval for assistants | Phase 9 |
| Activity list, **Undo**, **Allow** | M5 | No activity log | Phase 9 |

## Count

Penpot has 42 phone screens. To count them, run
`ls docs/design/penpot | grep -vcE "^(Flow|Tokens)"`.

- **32 screens need only live routes:** B2, B3, B4, B5, C2, C3, C4, E1,
  E2, E3, E4, F1.4, F1.5, F1.6, F1.6b, F1.7, F1.8, H1 to H4, M2 and P1 to
  P10.
- **4 screens work in part:** B1, C1, C5 and F1.1. The tables above name
  the part that waits. On C5 only Assistants waits.
- **6 screens wait for phases 9 and 10:** F1.2, F1.3, M1 and M3 to M5.

The tab bar on B2, C2, C5, E1 and E3 shows **Snap** and **Progress**. Both
are live.
