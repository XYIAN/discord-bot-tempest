# Debugging and inspection

## Read data as data. Screen control is a last resort.

Reviewing how members are actually being answered means reading `#tempest-ai`.
The first few times, that was done by driving the Discord desktop app with
screenshots — scrolling, zooming, reading text off images. It is slow, it takes
a dozen round trips to read what one command prints, and it risks real damage:
in one session it typed into somebody's half-written DM.

**The content is text. Fetch it as text.**

```bash
npx tsx src/scripts/read-channel.ts tempest-ai 40
npx tsx src/scripts/read-channel.ts general 20
```

Reads `DISCORD_TOKEN` and `GUILD_ID` from `.env`, prints the messages with
authors, timestamps and reply context. One command, complete output, nothing to
misclick.

The same rule applies everywhere:

| want | use | not |
|---|---|---|
| recent channel messages | `read-channel.ts` | screenshots of Discord |
| what the bot answers | `answer-check.ts` | asking in Discord and reading it back |
| what a question retrieves | `retrieval-report.ts` | reasoning about it |
| deploy status | `gh api repos/OWNER/REPO/deployments` | the Railway dashboard |
| the knowledge base | read `seed-facts.ts` | `/fact list` in Discord |

**Check for an API, a file, or a CLI before reaching for the screen.** If none
exists and the task will recur, write the script — `read-channel.ts` took five
minutes and replaced an activity that was costing many minutes every time.

## When screen control IS the right tool

Two cases, both because no API exists:

1. **iPhone Mirroring, to capture game data.** Wittle Defender has no API and no
   wiki worth trusting; the only source is the game itself. See
   `docs/capture/treasures-runes.md`, and note the hard rules there — the Shop
   screen has cost real money.
2. **Acting as Kyle on Discord** — test messages, admin-only commands. The bot
   cannot ask itself a question, and neither can a bot token: the bot ignores
   its own messages. Use **Claude in Chrome** (Kyle's real logged-in browser),
   NEVER desktop screen control of the Discord app. Desktop control is reserved
   for iPhone Mirroring alone.

Anything else — reading, checking, measuring — should be text.

## Verify the layer that matters

Two failures came from checking the wrong thing:

- **Retrieval passing while the answer was wrong.** Every test asked "is this
  fact retrieved?"; none asked "what does the bot say?". A stale instruction
  suppressed correct data and all 211 tests passed. `answer-check.ts` exists
  because of this.
- **Measurement reading a different source than production.**
  `retrieval-report.ts` reads `SEED_FACTS` while the bot reads the store. Facts
  were truncated at 500 characters in the store for weeks and every measurement
  showed them intact.

Before trusting a measurement, ask what production reads and whether your tool
reads the same thing.

## Prove a fix by breaking it

A test that passes is not evidence until you have seen it fail. Reintroduce the
bug, watch the test go red, restore. Several guards in this repo passed while
the bug was live:

- one matched lowercase `runes` and missed capital `Rune`;
- one used a ±260-character window to find an exemption and picked the phrase up
  from a different sentence;
- two encoded a particular wording and broke when the fact was rephrased,
  despite the corpus still being correct.

Each was found by sabotaging the input, not by reading the test.
