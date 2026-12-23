# EatOps

> You just want dinner. Unfortunately, 12 departments have to approve it.

EatOps decides what to cook with what is in your fridge. It also treats that decision as a government operation: your onion is inspected, your budget is audited, your colleagues vote, and nobody eats until the Certificate Office issues a certificate.

The bureaucracy is a joke. The recipes, the allergy checks and the workflows behind them are real. It was built for Inngest's [12 Days of Workflows](https://www.inngest.com/12-days-of-workflows), and uses all twelve patterns.

![Voting on a recipe: five stages at the top, the ballot in the middle, and one mark per department](docs/vote.png)

## Try it

1. Choose **Try it yourself**. Three simulated colleagues (Marie, Lucas and Sophie) join you, so you need no account and no friends.
2. Choose **Use a sample fridge**, or add your own ingredients.
3. Open the vote, cast your ballot, close it, and sign as Captain.
4. Collect your certificate and a recipe you can actually cook.

In a hurry? The landing page has three demos that play by themselves. **Allergy Detected** is the best one to watch: Sophie declares a nut allergy after pesto makes the shortlist, and Food Safety refuses it on the record.

**Technical Proof**, at the bottom of the page, lists every run ID, score and incident. When you run EatOps locally, each run links to the Inngest Dev Server.

## The twelve patterns

| Day | Pattern | What it does for dinner | Where |
|---|---|---|---|
| 1 | Durable steps | Each inspection is saved, so a retry never repeats finished work | `evaluate-recipes` |
| 2 | Fail fast | A declared allergen throws `NonRetriableError`; asking again will not make pesto nut-free | `inspect-safety` |
| 3 | Invoke | Safety, time and budget are separate functions with their own retries | `inspect-*` |
| 4 | Wait for event | The vote sleeps until the Captain closes it | `run-voting` |
| 5 | Sleep and cancel | The deadline closes the vote on time; cancelling dinner stops the runs waiting on it; a cron expires old operations | `voting-deadline`, `expire-sessions` |
| 6 | Concurrency keys | One evaluation at a time per dinner, five overall | `evaluate-recipes` |
| 7 | Throttling | Evaluations and inspections start at a limited rate | `evaluate-recipes`, `inspect-time`, `inspect-budget` |
| 8 | Debounce | A burst of fridge changes becomes one recalculation | `schedule-reevaluation` |
| 9 | Fan-out | One event, and one run, per simulated voter and per notification | `run-voting`, `notify-participants` |
| 10 | Priority | Dinners marked urgent jump the queue; today those are the demos | `evaluate-recipes` |
| 11 | Batching | Usage events are written in batches | `record-telemetry` |
| 12 | Agent Evals | Two scoring formulas compete through `group.experiment()`, and "Would you cook this again?" scores the one that chose your recipe | `evaluate-recipes`, `score-feedback` |

The functions are in [`functions.ts`](src/lib/inngest/functions.ts) and [`operations.ts`](src/lib/inngest/operations.ts).

## The twelve departments

They are not twelve AI agents. There is no LLM anywhere: each department is a name for a check the code really makes, and its stamp comes from a recorded run. They are numbered in the order they act, and time, safety and budget inspect in parallel.

| Department | Backed by |
|---|---|
| Ingredient Intelligence, Recipe Selection Bureau, Preference Affairs, Substitution Authority, Nutrition Committee | `evaluate-recipes` |
| Time Management Office | `inspect-time` |
| Food Safety Department | `inspect-safety` |
| Budget Control | `inspect-budget` |
| Democratic Review Board | `run-voting`, `cast-virtual-vote` |
| Executive Approval, Quality Assurance, Certificate Office | `final-approval` |

## How it works

```
Browser ──> Next.js API ──> Postgres (source of truth)
   ^            │                 ^
   │            └── event ──> Inngest ──> functions
   └────────── Supabase Realtime ─┘
```

- **Recipes are deterministic.** A catalog of 30 recipes is scored on ingredients, time, preferences and budget. The same fridge always gives the same answer.
- **Allergies are never put to a vote.** They block a recipe outright and are checked again before approval.
- **Changing the fridge during a vote voids the ballots**, because people voted on something else.
- **Identity is a signed token** issued when you create or join a dinner. Row-level security keeps each dinner's data to its own participants.

## Run it locally

You need Node 22 or later, pnpm, Docker and the [Supabase CLI](https://supabase.com/docs/guides/cli).

```bash
pnpm install
supabase start
cp .env.example .env.local    # fill in the values printed by: supabase status -o env
pnpm dev
```

In a second terminal, start the Inngest Dev Server:

```bash
npx inngest-cli@latest dev -u http://localhost:3000/api/inngest
```

Open http://localhost:3000 for the app and http://localhost:8288 for the runs.

The database schema is not part of this repository, so a fresh Supabase project starts without the tables EatOps needs. Use the deployed app to try it.

### Tests

```bash
pnpm test         # recipe engine and catalog
pnpm typecheck
```

The end-to-end scripts need the app, Inngest and Supabase running:

```bash
set -a && . ./.env.local && set +a
node scripts/smoke-solo.mjs
```

The others are `smoke-multiplayer`, `smoke-workflows`, `smoke-concepts`, `smoke-guards` and `smoke-proof`.

## Limits

- Costs and nutrition are estimates. Nutrition uses approximate reference values per ingredient.
- Allergen data covers the listed ingredients, not cross-contamination or brands. With a serious allergy, check the labels.
- The Inngest Dev Server accepts experiment scores but does not display them; comparing them in the dashboard needs Inngest Cloud. The app shows its own feedback totals either way.

## Stack

Next.js 15, React 19, TypeScript, Inngest SDK v4, Supabase (Postgres and Realtime), Zod and Vitest. Icons by [Lucide](https://lucide.dev).
