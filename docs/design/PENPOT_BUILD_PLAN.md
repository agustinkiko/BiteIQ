# Building the Penpot flows

The Penpot file "OpenBowl – Brand & App Samples" holds the app's design:
the Shared Table look, 10 flow maps and 42 phone screens. This page maps
each screen to the app and lists the order we build them in.

The pictures in [`penpot/`](penpot/) are exported from Penpot on
2026-12-02, after the consistency pass described below. Phases 1 to 4
are built. Penpot stays the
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
| F1.1 | Welcome | Built (see below) | 10 |
| F1.2 | Create account (Google, or email and password) | Built (see below) | 10 |
| F1.3 | Check your email | Built (see below) | 10 |
| F1.4 | About you | Built | 2 |
| F1.5 | Your goal | Built | 2 |
| F1.6 | Activity | Built | 2 |
| F1.6b | Steep pace check | Built | 2 |
| F1.7 | Your target | Built | 2 |
| F1.8 | Household | Built | 5 |
| C1 | Sign in | Built (email and password, plus Google) | 3, 10 |
| C2 | Diary | Built | 3, 5 |
| C3 | Nutrition | Built | 3 |
| C4 | Goals | Built | 3 |
| C5 | Me | Built (5 of the rows, see below) | 3, 5 |
| E1 | First day | Built | 3, 4 |
| E2 | No match | Built | 4, 5 |
| E3 | Offline | Built (see below) | 4, 5 |
| E4 | Food search is down | Built | 4 |
| B3 | Add to meal, usual foods | Built (no Barcode chip, see below) | 4, 5 |
| B4 | Confirm portion, cooking fat | Built | 4 |
| B5 | Weekly check-in | Built | 6 |
| H1 | Household | Built | 5 |
| H2 | Cook a shared pot | Built | 5 |
| H3 | Today, your share is waiting | Built | 3, 5 |
| H4 | Log your share | Built | 5 |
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
| M1 | Where your diary lives | Built (see below) | 10 |
| M2 | AI for photos | Preview only | 8 |
| M3 | Connect an assistant | Preview only | 9 |
| M4 | Approve access | Missing | 9 |
| M5 | Assistant activity | Missing | 9 |

## Where the app differs from Penpot, and why

- **Onboarding step 5 (F1.8).** "Join <name>'s kitchen" shows only when
  the person opened an invite link before signing in. A used or expired
  link says so and offers the other two choices. The goal is saved on
  step 4, so step 5 has no Back.
- **Tab bar.** The app shows Today, Diary, a center **Log** button,
  Progress and Me. Snap replaces **Log** in phase 8, when the server can
  read photos.
- **Progress tab.** Penpot has no board for it. It shows the trend weight
  with the B5 chart, **Log weight**, the real burn (or what it still
  needs) and the last 10 weigh-ins. Tap a weigh-in to edit or delete it.
  Penpot has no board for the weigh-in form either.
- **Weekly check-in (B5).** It opens from Today, Progress and Goals, so it
  has a back arrow and no tab bar. "Week of" names the Monday that starts
  this week. Without enough data it says what is missing ("Log your
  weight again on or after Mon, Dec 21") and offers **Log weight** and
  **Keep**. After an answer it shows the new target and the next Monday.
  When the suggestion equals the target, only **Keep** shows.
- **Today (E1, B2, E3).** Today always shows today. Other days are on
  Diary. "Repeat Monday's" shows on an empty meal when an earlier day has
  that meal. It names yesterday, a weekday in the last week, or a date.
  The kitchen's people show in the top-right corner. The H3 pot card
  shows for a pot someone else cooked in the last 48 hours that still has
  food left, until you take a share or tap "Not tonight". "Add my 300 g"
  adds to the meal for the time of day. E3 says "Shared pots update when
  you reconnect" but not "so Mia may not see your 300 g yet": a pot share
  is never saved on the phone, because the pot could run out meanwhile.
  Offline, "Add my 300 g" says the share needs a connection.
- **Today check-in card.** Penpot has no board for it. A small card under
  the shared pot cards shows while this week's check-in waits for an
  answer and Adaptive is on.
- **Add to meal (B3).** The **Quick add** and **Recipes** chips show.
  **Barcode** needs phase 8. The search field has no microphone. A food
  is "usual" for a meal after you log it in that meal on 2 days. Recipes
  do not show in the usual list yet; they show when the search matches
  their name.
- **Recipes (Flow 5).** Penpot has no recipe boards, so the recipe screens
  follow the flow map in the Shared Table style: name, ingredients from
  the food database, servings and weight, then saved and shared. The
  total weight starts at the raw weight of the ingredients. A recipe
  cannot be edited yet. A portion is logged in servings or grams.
- **Shared pots (H2, H4, Flow 4).** H2 lists the recipe's ingredients and
  asks for the cooked weight. H4 adds a "Same as <name>'s" chip only when
  someone else has taken a share. Editing or deleting a share gives the
  grams back to the pot. A copied share is a plain copy that takes
  nothing from the pot.
- **Portion (B4).** The unit chips come from the food's serving sizes, so
  "oz" shows only for a food that has it. The chips sit under the amount.
  A cooking fat is saved as its own diary entry, so you can edit or delete
  it alone. The screen lists 6 nutrients. Penpot shows a note about 18.
- **No match (E2).** "Create it as a recipe" opens a new recipe with the
  searched name.
- **Quick add.** Penpot has no board for the quick add form. The app
  asks for calories, an optional name and optional macros. The diary
  marks the entry "Estimate".
- **Diary (C2).** The copy button copies a whole day after you confirm.
  A past day copies to today. On today, it copies the day before. Penpot
  has no board for the confirm step. Pot shares show a "Shared pot" badge
  and recipe portions a "Recipe" badge. Both open an editor in grams.
- **Nutrition (C3).** A nutrient no food reported shows "Not reported" and
  no total. The 7-day chart from the old screen stays below the board's
  content.
- **Goals (C4).** The "Adaptive" switch saves at once. "Set my own
  number" sits under it and lets people type a target. An accepted
  check-in saves its target as their own number, so that switch shows on
  after one. Goal type and pace can be changed here, and goal weight stays.
  The Weekly check-in row sits under the macros.
- **Me (C5).** Household, Goals, Nutrition, Food sources and Units are
  shown. Food sources reads "USDA + shared recipes" in a kitchen and
  "USDA + your recipes" outside one, and does not open. Export and Delete
  need phase 7. AI for photos needs phase 8. Assistants needs phase 9.
  Penpot has no Nutrition row.
- **Household (H1).** Any member can make an invite link. Only the owner
  sees remove buttons. Kitchen rename and pot delete are not built.
- **Welcome (F1.1).** The copy matches the board. On a closed server,
  Welcome says the server is private and offers only **Sign in**.
- **Create account (F1.2).** The form asks for a name too, because an
  account needs one; About you starts with it. There is no "I agree to
  the Terms and Privacy Policy" box: the project has no terms page yet.
  On a closed server, the form is replaced by "This server is private".
- **Check your email (F1.3).** A web page cannot open a mail app, so the
  main button is "Open Gmail" (or Outlook, Yahoo Mail, iCloud Mail,
  Proton Mail) for those addresses and is hidden for others. Resend
  waits one minute.
- **Invite links while signed out.** The web app keeps the invite from
  `/join/<token>` through sign-up and sign-in. The confirm link in the
  email carries it too, so it works when the email opens another
  browser. After setup, step 5 offers "Join <name>'s kitchen".
- **Recovery.** Penpot has no boards for "Forgot password", its "Check
  your email" step or "New password". The app builds them in the same
  style. A server without email says so and asks people to contact the
  person who runs it.
- **Sign in (C1).** "New here? Create an account" becomes "This server
  is private" on a closed server with no Google sign-in.
- **Where your diary lives (M1).** On the web, a page can sign in only
  to the server that served it, so M1 names this page's server and
  **Go to my server** opens the other server's page. The native app
  checks the server and uses it after the app is opened again. The "On
  my own server" text reads "Sync and households, on a server you run."
  The board also names MCP and your own AI model, which wait for phases
  9 and 8. "Move later with one export file" waits for phase 7.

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
