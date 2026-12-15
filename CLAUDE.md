# Tempest Bot — agent notes

Discord hub bot for the **Tempest** guild in **Wittle Defender** (Habby). TypeScript, discord.js v14, Node 26 (24 on Railway), deployed on Railway (auto-deploy from `main`).

## Architecture rules (keep these invariants)

- **Feature modules are the unit of everything.** Each folder in `src/features/` exports a `FeatureModule` (commands, events, jobs, init) registered only in `src/features/index.ts`. Features NEVER import each other — shared behavior lives in `src/lib/` (e.g. the achievements engine in `src/lib/achievements/service.ts` is how features record stats).
- **No hardcoded snowflakes or role-name strings in feature code.** All channels/roles/tiers/identity live in `src/config/guild.ts` (name-first, optional id override). Env config is parsed once in `src/config/env.ts` — read `ctx.config`, never `process.env`.
- **All state is persisted** via `ctx.stores.store<T>(name, defaults)` (atomic JSON files under `DATA_DIR`, one file per store). Never keep state that matters in module-level variables — redeploys are frequent. In-memory is OK only for throwaway rate-limit maps.
- **package.json is the single version source.** The releases feature posts deploy notices + changelog automatically on boot (dedupe is persisted). To ship release notes, add a `## [x.y.z]` section to CHANGELOG.md and bump the version — no manual posting.
- **No `Co-Authored-By`/`Generated with` trailers in commit messages.** Kyle's explicit rule — those trailers surfaced in the #bot-logs deploy notice and #changelog (both derive from the commit message) and read as useless noise. Deploy notices use only the commit subject line (`commitSubject`), and commits themselves must not carry the trailer.
- Interaction/handler errors are caught by the registry/scheduler — don't crash-guard every handler, but do keep independent steps (role grant vs message send) in separate try/catches when one shouldn't block the other.
- **All messaging goes through the bot token (single identity)** — never per-channel webhooks (Kyle's explicit preference over the archero2 bot's webhook spaghetti). The one exception: the lobby relay creates webhooks to impersonate relayed users' names/avatars across servers.
- **Notifications are additive — never replace a public announcement with a DM (or vice versa).** Kyle's explicit rule after an agent once swapped the #general welcome post for a DM on the old bot. Public post + `safeDm` (src/lib/discord/dm.ts) live side by side in separate try/catches.

## Commands

- `npm run dev` — tsx watch mode
- `npm run typecheck` / `npm test` / `npm run lint` — run all three before committing
- `npm run build && npm start` — what Railway runs
- **CI** — `.github/workflows/ci.yml` runs typecheck, lint, test and build on Node 24 and 26 on every PR and every push to `main`. It does NOT gate the deploy by itself: Railway deploys on push unless "Wait for CI" is enabled on the service.

## Gotchas

- Slash commands are registered per-guild on `clientReady` — no separate registration script.
- **Production runs OpenAI `gpt-4o-mini`, not Claude.** `createLlmClient` prefers
  Anthropic when its key is set, but Kyle does not set it — Anthropic costs
  roughly 5x and is not an option for the foreseeable future. Assume a SMALL
  model when writing prompts and facts:
  - it follows the most directive sentence it can find, and does not weigh it
    against the surrounding data;
  - it does not reconcile two facts that disagree — it picks one;
  - it will not notice that a stale "no rune data" line is outranked by 72 rune
    facts sitting beneath it.
  So the retrieval and the facts have to be unambiguous. **The system does the
  reasoning, not the model.** A contradiction anywhere in the corpus is a
  coin-flip on the answer, which is why the drift guards matter more here than
  they would with a frontier model.
- The **weekly** memory-sync job (Sat 09:00 PT, an hour before the sync report) files LLM-extracted facts as **pending**; they only join the prompt after `/fact approve`. It was nightly — at this guild's volume that spent an LLM call most days on a handful of questions.
- `.env` is local only. Railway needs: DISCORD_TOKEN, DISCORD_CLIENT_ID, GUILD_ID, OWNER_ID, OPENAI_API_KEY, DATA_DIR (pointing at a mounted volume). Do NOT set ANTHROPIC_API_KEY — createLlmClient prefers it, and it costs ~5x.
- **Retrieval tests do not check answers.** Every test asks whether a fact is
  retrieved; none asks what the bot says. That shipped a real failure — the bot
  declined a rune question while holding 72 rune facts, because a stale spine
  instruction outranked them. Before shipping a knowledge or prompt change run
  `OPENAI_API_KEY=... npx tsx src/scripts/answer-check.ts`, which asks the
  real model and asserts on the answer.
- **The retrieval corpus is now OVER the prompt budget**, so `selectRelevantFacts` runs on every answer. Adding facts no longer just adds — it changes what gets selected. `npx tsx src/scripts/retrieval-report.ts "a question"` shows what a question actually retrieves.

## Lessons that cost us (v0.6.0 debugging)

The "SW = Starlight Weaver" bug had **two independent causes** and was fixed
three times before either was found. Both are now guarded by tests, but the
shapes generalise:

- **Two correct fixes can fail to compose.** Abbreviation resolution ran
  *after* retrieval, so `"is SW good?"` retrieved zero Starlight Weaver facts
  while the prompt confidently said "SW = Starlight Weaver". Each fix was right
  alone. When you add a stage to a pipeline, check what runs before it.
- **Harmless bugs become critical when a threshold moves.** That one was
  invisible for weeks because the whole corpus fit in one prompt. Crossing the
  budget activated it. When a limit changes, re-examine everything that was
  "fine because it never mattered".
- **Verify a negative against the WORST case.** "Does the popup truncate?" was
  tested against a treasure whose text happened to fit — so it passed for the
  wrong reason and a correct fact got "corrected" into a wrong one.
- **Measurement tooling must read what production reads.** `retrieval-report`
  reads `SEED_FACTS` directly while the bot reads the store. Facts were being
  truncated at 500 chars in the store for weeks and every measurement showed
  them intact.
- **Summary facts rot.** Anything of the form "the only X", "verified on N",
  "three of them" drifts the moment a fact is added. Prefer a mechanically
  checkable claim, and add a test that compares the summary to reality.

## Inspecting the live bot — read text, don't drive the screen

`docs/coding-standards/debugging.md` has the full rule. The short version:

- `npx tsx src/scripts/read-channel.ts tempest-ai 40` prints recent messages as
  text (uses DISCORD_TOKEN from `.env`). Use this to see how members are
  actually being answered — NOT screenshots of the Discord app.
- `OPENAI_API_KEY=... npx tsx src/scripts/answer-check.ts` asks the real model
  the real questions and asserts on the ANSWER.
- `gh api repos/XYIAN/discord-bot-tempest/deployments` for deploy status.

**Screen/browser control has exactly two legitimate uses here, each with its
own tool:** (1) iPhone Mirroring via desktop control — ONLY for capturing game
data from Wittle Defender; never drive other desktop apps with it. (2) Acting
as Kyle on Discord (test messages, admin commands like `/fact approve`) — ONLY
via **Claude in Chrome** (his real logged-in browser), never the desktop app.
The bot ignores its own messages, which is why these need his account at all.
Everything else — reading, checking, measuring — has a text path; find it or
write it.

## Driving the game (iPhone Mirroring)

Capture notes and method live in `docs/capture/treasures-runes.md`. Two hard rules:

- **Never click anything on the Shop screen.** Info `?` icons sit ~8px from
  purchase buttons and appraisal executes with NO confirmation. This cost 3,900
  of Kyle's gems. Ask him to open the reward preview, then drive only the pool
  grid inside it.
- Long-press opens details on the Treasure/Fuse screens but *dismisses* the Shop
  preview. Popups there need a slow multi-step drag to scroll — `scroll` and
  `left_click_drag` both do nothing.
