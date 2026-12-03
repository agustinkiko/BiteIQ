# Building the Penpot flows

The Penpot file "OpenBowl – Brand & App Samples" holds the app's design:
the Shared Table look, 10 flow maps and 42 phone screens. This page maps
each screen to the app and lists the order we build them in.

The pictures in [`penpot/`](penpot/) are exported from Penpot on
2026-12-02, after the consistency pass described below. Penpot stays the
source of truth.

[Backend support](BACKEND_SUPPORT.md) lists each step and button with the
server route behind it, or the phase that adds the route.

## Rules every board follows

The consistency pass on 2026-12-02 made all boards follow these rules.
The Tokens board holds the same rules.

- **One tab bar:** Today, Diary, Snap, Progress, Me. Only the main tabs
  show it. A screen with a back arrow has no tab bar.
- **One Today layout:** date, "Today", the "Left for today" card with the
  macro line, then meals.
- **Three button sizes:** the main button is 56 high, the second button
  is 52 high, and a button inside a card is 44 high.
- **One wording for adding food:** "Add to dinner · 288 kcal", with the
  meal name in lowercase.
- **One example person:** Jo, target 2,100 kcal, on Tue, Nov 24.
- **Flow maps show server status.** Each step is marked "live" or
  "phase N". The Legend board explains the marks.

## Order of work

Each phase is one pull request, so each can be checked and shipped alone.

| Phase | What | Screens | Needs server work |
|---|---|---|---|
| 1 | Shared Table look: colors, Fraunces and DM Sans, gradients, cards, inputs, tab bar | Tokens board | No |
| 2 | Get started: about you, goal and pace, activity, target | F1.4, F1.5, F1.6, F1.6b, F1.7 | No |
| 3 | Everyday screens | E1, H3 (without the pot card), C2, C3, C4, C5, C1 | No |
| 4 | Log food: usual foods, portion with cooking fat, no match, search down, offline, copy a meal or day | B3, B4, E2, E3, E4, Flow 3, Flow 7 | Usual and recent foods, quick add saved on the server and marked "estimate", cooking fat, copy |
| 5 | Household, shared recipes and shared pots | H1, H2, H3, H4, F1.8, Flow 4, Flow 5 | Kitchens, members, invites, recipes, pots, shares |
| 6 | Weekly check-in | B5, Flow 6 | Weigh-ins, trend, burn estimate |
| 7 | Account and data | C5 actions, Flow 8 | Export, delete account |
| 8 | Photo logging | P1 to P10, M2, Flow 9 | AI settings for any provider with your own key, photo reading, barcode lookup |
| 9 | Assistants (MCP) | M3, M4, M5, Flow 10 | MCP endpoint, sign-in approval, activity log |
| 10 | Create account, verify email, recovery, change server | F1.1, F1.2, F1.3, Flow 1, Flow 2, M1 | Open sign-up with email and password or Google, email sending |

## Screen status

"Built" means the screen matches its Penpot board in the app. "Old" means
the app has a screen for this job, but in the old layout.

| Board | Name | Status | Phase |
|---|---|---|---|
| Tokens | Shared Table tokens | Built | 1 |
| F1.1 | Welcome | Missing | 10 |
| F1.2 | Create account (Google, or email and password) | Missing | 10 |
| F1.3 | Check your email | Missing | 10 |
| F1.4 | About you | Built | 2 |
| F1.5 | Your goal | Built | 2 |
| F1.6 | Activity | Built | 2 |
| F1.6b | Steep pace check | Built | 2 |
| F1.7 | Your target | Built | 2 |
| F1.8 | Household | Missing | 5 |
| C1 | Sign in | Built (email and password, plus Google) | 3 |
| C2 | Diary | Built | 3 |
| C3 | Nutrition | Built | 3 |
| C4 | Goals | Built | 3 |
| C5 | Me | Built (3 of the rows, see below) | 3 |
| E1 | First day | Built | 3 |
| E2 | No match | Missing | 4 |
| E3 | Offline | Old (queue works, no banner) | 4 |
| E4 | Food search is down | Missing | 4 |
| B3 | Add to meal, usual foods | Old | 4 |
| B4 | Confirm portion, cooking fat | Old | 4 |
| B5 | Weekly check-in | Missing | 6 |
| H1 | Household | Missing | 5 |
| H2 | Cook a shared pot | Missing | 5 |
| H3 | Today, your share is waiting | Missing | 5 |
| H4 | Log your share | Missing | 5 |
| P1 | Today with Snap | Missing | 8 |
| P2 | Camera | Preview only | 8 |
| P3 | Reading your plate | Missing | 8 |
| P4 | Check it | Preview only | 8 |
| P5 | Fix an item | Missing | 8 |
| P6 | Logged, with undo | Missing | 8 |
| P7 | Not sure | Missing | 8 |
| P8 | Offline photos | Missing | 8 |
| P9 | No AI on this server | Missing | 8 |
| P10 | Barcode and label | Preview only | 8 |
| M1 | Where your diary lives | Missing | 10 |
| M2 | AI for photos | Preview only | 8 |
| M3 | Connect an assistant | Preview only | 9 |
| M4 | Approve access | Missing | 9 |
| M5 | Assistant activity | Missing | 9 |

## Where the app differs from Penpot, and why

- **Onboarding has 4 steps, not 5.** Step 5 is Household (F1.8), which
  needs the household server work in phase 5.
- **Tab bar.** The app shows Today, Diary, a center **Log** button and
  Me. Snap replaces **Log** in phase 8, when the server can read photos.
  Progress appears in phase 6, when the server stores weigh-ins.
- **F1.7 note.** Penpot says the app "learns your real burn each Monday".
  That needs the weekly check-in (phase 6), so until then the note says
  the target is a starting point.
- **Today (E1, H3).** "Quick add calories" shows only when the quick add
  preview is on, and there is no "After a few days" tip. Both wait for
  phase 4. The shared pot card on H3 waits for phase 5. Today always shows
  today. Other days are on Diary.
- **Today macros.** Penpot shows the macros as one line inside the "Left
  for today" card. The app shows them as three bars in a card below it.
- **Diary (C2).** The top-right button opens Nutrition. Penpot shows "copy
  day" there, which waits for phase 4. In Penpot, a tap on the day total
  opens Nutrition.
- **Nutrition (C3).** A nutrient no food reported shows "Not reported" and
  no total. The 7-day chart from the old screen stays below the board's
  content.
- **Goals (C4).** There is no "Adaptive" switch or weekly check-in row:
  both need phase 6. In their place, "Set my own number" lets people type
  a target. Goal type and pace can be changed here, and goal weight stays.
- **Me (C5).** Only Goals, Nutrition and Units are shown. Household and
  Food sources need phase 5. Export and Delete need phase 7. AI for photos
  needs phase 8. Assistants needs phase 9. Penpot has no Nutrition row.
- **Sign in (C1).** No "Forgot password?", "New here? Create an account"
  or "Change server" yet. They need phase 10.

## Product choices

These were open questions. The answers are below.

- **Phase 10, how people join.** Decided 2026-12-02: offer both email and
  password and Google sign-in.
- **Phase 8, which AI reads photos.** Decided 2026-12-02: any provider
  (Anthropic, OpenAI, or OpenAI-compatible such as OpenRouter).
- **"Manage plan" on Me.** Decided 2026-12-02: leave it out for now.

## How the pictures were made

Each picture is one board, exported as a PNG by the Penpot MCP plugin
(`export_shape`) with the file open in a browser tab. After a design
change, export the changed boards again and replace the files in
[`penpot/`](penpot/).

You can also draw the boards without the plugin. The result is close,
but icons and some rings are simplified. The Penpot file data is stored
in the `file_data` table of the Penpot database (type `main`): 6 header
bytes, then a zstd frame. Shapes inside the frame are transit JSON.

1. Save the row's `data` to a file, then `tail -c +7 file | zstd -dc > raw`.
2. `python3 scripts/penpot/decode.py raw shapes.json`
3. `SHAPES=shapes.json python3 scripts/penpot/render.py svg F1. C1 H1`
   (board name prefixes).
4. `PLAYWRIGHT_CORE=<path to playwright-core> node scripts/penpot/snap.js svg docs/design/penpot`
