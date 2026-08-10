# Writing knowledge facts

Read this before adding a batch of facts to `src/features/ai/seed-facts.ts`.

Fact keys are not just identifiers any more — **retrieval reads them**. A key
written in the wrong shape still stores fine and still shows up in `/fact list`,
but it quietly loses the machinery that makes the bot answer well. Nothing
fails; answers just get worse.

## The key convention

```
hero-<hero-name>-<aspect>      hero-blazing-archer-passive
                                hero-night-baron-main-skill
                                hero-draconic-empress-ascend-1-2
```

`<hero-name>` is the hero's name in lowercase with dashes. `<aspect>` can be any
number of words — `passive`, `main-skill`, `ascend-1-2`, `synergy-atkspd` all
work.

**Every hero needs exactly one `hero-<name>-identity` fact.** That is not a
style rule. `heroRosterFrom()` builds the roster by collecting identity keys, and
`heroSlugForKey()` matches every other key against that roster by longest name.
A hero with no identity fact is not in the roster, so:

- naming him in a question will not pull his other facts in,
- his abbreviation will not resolve (`SW`, `BA`, …),
- his facts fall back to plain keyword scoring.

Non-hero keys are free-form: `elements-list`, `star-unlock-ladder`,
`exweapon-swordmaster`. Only use the `hero-` prefix for facts about a specific
hero — `hero-level-vs-stars` is a general levelling mechanic and is correctly
excluded from the roster, but the prefix is misleading. Prefer `level-vs-stars`
for new general facts.

## What retrieval does with them

Today the whole corpus (~108k chars) fits inside the 140k budget, so every fact
goes into every prompt and none of this matters. It starts mattering the moment
the corpus outgrows the budget — which is the point of writing it down now.

When selection engages:

1. **The spine** always goes in — see `SPINE_KEYS` in `retrieval.ts`. These are
   facts needed to read every other fact: the abbreviation table, the element
   vocabulary, the role-reading guidance, and the list of what the bot has no
   data on.
2. **Named heroes** contribute their whole family. Naming a hero anywhere in the
   recent conversation pins every `hero-<that-name>-*` fact.
3. **Everything else** is scored on distinct keyword overlap and filled to
   budget. Zero-scoring facts are never included — the prompt is not padded.

## Rules learned the hard way

**Write the fact that answers the question, not only the mechanics.** The bot
called Blazing Archer a "main damage dealer" for days while holding every one of
his mechanics, because no fact said what his *job* was. If a question keeps
coming out wrong after you have confirmed the facts reach the prompt, add a fact
stating the conclusion. An instruction competes with everything else in the
prompt; a fact is what the bot is already told to answer from.

**Keep the "what I don't know" facts honest.** `gap-runes-treasures-pantheon` is
in the spine and tells the bot what it does *not* know, which is why it says
"I don't have any data yet on sigils" rather than inventing them. The moment you
add facts on one of those topics, remove that topic from the gap fact **in the
same commit**. A test enforces this and will tell you.

When a topic moves from "nothing" to "partial", it needs its own caveat fact in
the spine rather than just dropping out of the gap fact. Runes did this in
v0.6.0: Ice is captured and four elements are not, so `runes-coverage-caveat`
took over the job for that topic and was added to `SPINE_KEYS`. **Update that
caveat as each element lands** — a stale "Fire is not captured yet" is exactly
the contradiction the gap-fact test exists to prevent, and no test can catch it
once the topic has left the gap fact.

Entity facts get families: `rune-<name>-identity` plus `rune-<name>-tiers`. The
identity key is what puts the treasure on the rune roster, same as heroes — see
`ENTITY_PREFIXES` in `retrieval.ts`. Without it, naming a treasure will not pull
its ladder in.

**A fact supplies data; a rule asks for behaviour; only code guarantees it.**
Proved three times. Hero abbreviations needed all three: the table as a fact, a
prompt rule to look it up, and finally `abbreviations.ts` resolving them before
the model sees the message. If the thing you need is a *lookup* or a *format*
guarantee, go straight to code.

## Retrieval tests are NOT enough — check the answer

Every automated test in this repo asks whether a fact is **retrieved**. None
asks what the bot **says**. That gap shipped a real failure: a member asked
"I need rune help" and was told the bot had no rune data, while 72 rune facts —
62 of them named treasures with full ladders — were in that exact prompt. All
211 tests passed, and had to: they were verifying the wrong layer.

The cause was a stale INSTRUCTION outranking correct data. `prompt.ts` carries a
correct rule to decline when the facts do not cover something, and a spine fact
still listed "Rune" among the systems it knew nothing about. An instruction
beats scattered data every time, so the bot declined a question it could have
answered in detail.

**Before shipping a change to `seed-facts.ts` or `prompt.ts`, run:**

```bash
OPENAI_API_KEY=... npx tsx src/scripts/answer-check.ts
```

It runs against whichever provider the bot itself would pick — in production
that is **gpt-4o-mini**, because Anthropic costs about 5x and is not in use.
Write for that model: it follows the most directive sentence it finds and does
not reconcile facts that disagree. Every contradiction in the corpus is a
coin-flip on the answer.

It asks the real model the real questions and asserts on the answer. The
`mustNotSay` half is the important one — it catches the bot DECLINING something
it can answer, which retrieval tests are structurally blind to. It also carries
negative controls (Fire treasures, the pantheon) so a fix for over-declining
cannot swing into inventing.

`retrieval-report.ts` answers "did the fact reach the prompt". `answer-check.ts`
answers "did the member get the right answer". You need both, and only the
second one is the thing you actually care about.

## Checklist

- [ ] Every new hero has a `hero-<name>-identity` fact.
- [ ] Keys use the `hero-<name>-<aspect>` shape; general facts avoid the prefix.
- [ ] Keys are never renamed — they tie the entry to the fact already in the
      store. Edit `text` freely.
- [ ] If you covered a topic listed in the gap fact, update the gap fact too.
- [ ] `npm run typecheck && npm test && npm run lint` all pass.
- [ ] `npx tsx src/scripts/retrieval-report.ts "a question a member would ask"`
      shows the fact reaching the prompt.
- [ ] `OPENAI_API_KEY=... npx tsx src/scripts/answer-check.ts` passes — the
      bot ANSWERS correctly, not merely retrieves correctly. Retrieval passing
      while the answer is wrong is exactly how the rune-help bug shipped.
- [ ] No fact claims ignorance of a topic another fact now covers. Check the
      spine especially — those are in every prompt and outweigh everything.
