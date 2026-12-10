# Backend support for each Penpot flow

This page lists every step and button in the Penpot flows. For each one
it names the server route that supports it, or the build phase that adds
the route. The flow maps in Penpot show the same status on each step.

Checked on 2026-12-03 against `server/src/app.ts` and
`server/src/modules/*/routes.ts`.

To list the routes again, run this command in `server/`:

```sh
grep -rnoE "app\.(get|post|put|patch|delete|all)\(\s*\"[^\"]+" src --include=*.ts
```

## What the words mean

- **Live** means the server on `main` has the route today.
- **Live (phase 9)** means the phase 9 branch adds the route. It is live
  once that branch merges.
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
| Goals | `GET /api/goals`, `POST /api/goals/calculate`, `PUT /api/goals` |
| Diary | `GET /api/diary/:date`, `POST /api/diary/:date/entries`, `PATCH /api/diary/entries/:id`, `DELETE /api/diary/entries/:id` |
| Quick add | `POST /api/diary/:date/quick-add`, `PATCH /api/diary/quick-add/:id` |
| Copy | `POST /api/diary/:date/copy`, `GET /api/diary/:date/previous-meals` |
| Foods | `GET /api/foods/search`, `GET /api/foods/:id`, `GET /api/foods/usual`, `GET /api/foods/cooking-fats` |
| Assistants (phase 9) | `GET /api/assistants`, `PUT /api/assistants/access`, `DELETE /api/assistants/connections/:id`, `GET /api/assistants/activity`, `POST /api/assistants/activity/:id/undo`, `POST /api/assistants/activity/:id/allow` |
| MCP (phase 9) | `POST /api/mcp` (Streamable HTTP, bearer token). `GET` and `DELETE` answer 405. |
| OAuth for MCP clients (phase 9) | `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-protected-resource/api/mcp`, `GET /.well-known/oauth-authorization-server`, `POST /api/oauth/register`, `GET /api/oauth/authorize`, `GET /api/oauth/requests/:id`, `POST /api/oauth/requests/:id/decision`, `POST /api/oauth/token`, `POST /api/oauth/revoke` |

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
| "This gets smarter" note | F1.7 | No weigh-ins or burn estimate | Phase 6 |
| **Join kitchen & start** | F1.8 | No households | Phase 5 |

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
| **Quick add** from a photo | P7, P9 | Same route. The screens wait for photo logging. | Phase 8 |
| **Create it as a recipe**, **Recipes** | E2, B3 | No recipes | Phase 5 |
| Search is down, **Try search again** | E4 | `GET /api/foods/usual` still answers | Live |
| Offline queue, "Not synced" | E3 | `clientId` on create makes a retry safe, for a food and for a quick add | Live |
| "Shared pots update when you reconnect" note | E3 | No pots | Phase 5 |
| **Barcode** | B3, P10 | No barcode lookup | Phase 8 |
| **Repeat Monday's** | B2 | `GET /api/diary/:date/previous-meals`, then `POST /api/diary/:date/copy` with `mealType` | Live |

A search with fewer than 3 letters returns the foods you logged most
recently. The app does not use this. It reads `GET /api/foods/usual`,
which also returns the amount you last logged.

## Flow 4: Household and shared pots

| Step or button | Board | Server | Status |
|---|---|---|---|
| Household, members, **Invite someone** | H1 | No households or invites | Phase 5 |
| **Save pot & tell Mia** | H2 | No recipes or pots | Phase 5 |
| **Add my 300 g**, **Not tonight** | H3 | No pot shares | Phase 5 |
| **Add to dinner** from a pot | H4 | No pot shares | Phase 5 |

## Flow 5: Recipes

No recipe screen is designed yet. Every step needs phase 5.

## Flow 6: Weekly check-in

| Step or button | Board | Server | Status |
|---|---|---|---|
| Trend weight, burn estimate | B5 | No weigh-ins | Phase 6 |
| **Accept**, **Keep 2,100** | B5 | No check-in | Phase 6 |
| "Adaptive" switch, Weekly check-in row | C4 | No check-in | Phase 6 |
| Progress tab | Tab bar | No weigh-ins | Phase 6 |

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
| "Shared pot" badge | C2 | No pots | Phase 5 |

## Flow 8: Account and data

| Step or button | Board | Server | Status |
|---|---|---|---|
| Goals: target, goal, pace, macros | C4 | `GET /api/goals`, `PUT /api/goals` | Live |
| Units | C5 | `PATCH /api/me` | Live |
| **Sign out** | C5 | `/api/auth/sign-out` | Live |
| Household | C5 | No households | Phase 5 |
| Food sources | C5 | USDA search is live. No settings route. | Phase 5 |
| **Export my data** | C5 | No export | Phase 7 |
| **Delete account** | C5 | No delete | Phase 7 |
| AI for photos | C5, M2 | No AI settings | Phase 8 |
| Assistants | C5, M3 | `GET /api/assistants` | Live (phase 9) |
| Manage plan, billing | Flow map only | None | Later |

## Flow 9: Log food by photo

| Step or button | Board | Server | Status |
|---|---|---|---|
| **Snap** in the tab bar | All main tabs | No photo reading. The app shows **Log** with a plus sign until phase 8. | Phase 8 |
| Camera, **Add words**, modes | P2 | No upload or AI route | Phase 8 |
| Reading your plate | P3 | No photo reading | Phase 8 |
| Check it, **Add to lunch**, cooking fat question | P4 | No photo reading | Phase 8 |
| Fix an item, **Update** | P5 | No photo reading | Phase 8 |
| Logged, **Undo**, "Noted: your rice is usually 180 g" | P6 | No usual portions | Phase 8 |
| Not sure, **Tell me in words** | P7 | No AI route | Phase 8 |
| Offline photos | P8 | No photo queue | Phase 8 |
| No AI on this server | P9 | No AI settings | Phase 8 |
| Barcode and label | P10 | No barcode lookup | Phase 8 |

Phase 8 supports any AI provider with your own key: OpenRouter,
Anthropic, OpenAI, or an OpenAI-compatible server such as Ollama.

## Flow 10: Assistants (MCP)

| Step or button | Board | Server | Status |
|---|---|---|---|
| Assistants row | C5 | `GET /api/assistants` | Live (phase 9) |
| MCP address and copy button | M3 | `GET /api/assistants` gives the address. `POST /api/mcp` serves it. | Live (phase 9) |
| Access switches | M3 | `PUT /api/assistants/access` | Live (phase 9) |
| "Read my weight" switch | M3 | The switch is saved, but no tool reads weight until weigh-ins exist | Phase 6 |
| Connected assistants, last use, **Remove** | M3 | `GET /api/assistants`, `DELETE /api/assistants/connections/:id` | Live (phase 9) |
| **See what assistants did** | M3 | `GET /api/assistants/activity` | Live (phase 9) |
| An assistant finds the server and signs up | None | `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `POST /api/oauth/register` | Live (phase 9) |
| Sign in first, then approve | M4, C1 | `GET /api/oauth/authorize` sends the browser to `/connect/approve`. The app signs in, then shows the same request. | Live (phase 9) |
| Ticked rows, locked rows | M4 | `GET /api/oauth/requests/:id` | Live (phase 9) |
| **Approve**, **Deny** | M4 | `POST /api/oauth/requests/:id/decision`, then `POST /api/oauth/token` from the assistant | Live (phase 9) |
| The assistant reads and logs food | None | `POST /api/mcp`: 9 tools | Live (phase 9) |
| "By assistant" mark | C2, E1 | `GET /api/diary/:date` returns `assistant` on each entry | Live (phase 9) |
| Activity list | M5 | `GET /api/assistants/activity` | Live (phase 9) |
| **Undo** | M5 | `POST /api/assistants/activity/:id/undo` | Live (phase 9) |
| **Allow** | M5 | `POST /api/assistants/activity/:id/allow` | Live (phase 9) |
| "You asked Claude" card | M5 | MCP clients do not send the person's words | Later |

## Count

Penpot has 42 phone screens. To count them, run
`ls docs/design/penpot | grep -vcE "^(Flow|Tokens)"`.

- **9 screens need only live routes:** B4, C3, E1, E4, F1.4, F1.5, F1.6,
  F1.6b and M4.
- **13 screens work in part:** B1, B2, B3, C1, C2, C4, C5, E2, E3, F1.1,
  F1.7, M3 and M5. The tables above name the part that waits.
- **20 screens wait for phases 5 to 10:** B5, F1.2, F1.3, F1.8, H1 to H4,
  M1, M2 and P1 to P10.

The tab bar on B2, C2, C5, E1 and E3 shows **Snap** (phase 8) and
**Progress** (phase 6). The app shows **Log** in place of **Snap** and
hides **Progress** until those phases ship.
