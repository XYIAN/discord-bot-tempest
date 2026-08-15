/**
 * Ask the REAL model the REAL questions and check what it actually says.
 *
 *   OPENAI_API_KEY=... npx tsx src/scripts/answer-check.ts
 *   OPENAI_API_KEY=... npx tsx src/scripts/answer-check.ts --verbose
 *
 * Uses whichever provider the bot itself would pick, so this measures the model
 * that actually answers members. In production that is OPENAI / gpt-4o-mini —
 * Anthropic is roughly 5x the price and is not in use. That matters for how the
 * knowledge base has to be written: a small model follows the most directive
 * sentence it can find and does not reconcile contradictions. It will not
 * notice that a stale "no rune data" line is outranked by 72 rune facts. The
 * prompt has to be unambiguous because the model will not sort it out.
 *
 * WHY THIS EXISTS
 *
 * A member asked "I need rune help" and the bot replied that it had no
 * information on the rune systems — while 72 rune facts, 62 of them named
 * treasures with full skill ladders, sat in that very prompt.
 *
 * Every one of the 211 automated tests passed. They had to: every single one
 * asks whether a fact is RETRIEVED. Not one asks what the bot SAYS. A stale
 * instruction in the prompt that suppressed correct data was invisible to the
 * entire suite by construction — the wrong layer was being verified, and no
 * amount of extra retrieval tests would ever have caught it.
 *
 * So this checks the only thing that actually matters to a member: the answer.
 *
 * It costs real API calls, so it is a script rather than a test — run it before
 * shipping a change to seed-facts.ts or prompt.ts. `mustNotSay` is the load
 * bearing half: it catches the bot DECLINING a question it can answer, which is
 * the failure retrieval tests are structurally blind to.
 */
import { buildSystemPrompt } from '../features/ai/prompt.js';
import { SEED_FACTS } from '../features/ai/seed-facts.js';
import { guildConfig } from '../config/guild.js';
import { createLlmClient } from '../lib/llm/index.js';
import type { Fact } from '../features/ai/knowledge.js';

interface Case {
  question: string;
  /** Every one of these must appear (case-insensitive). */
  mustSay: string[];
  /** None of these may appear. Catches wrong answers AND wrongful declines. */
  mustNotSay?: string[];
  why: string;
}

/** Phrases that mean "I don't know" — the shape of the rune-help failure. */
const DECLINE = ["don't have", 'do not have', 'no data', "don't know", 'not captured', 'no information'];

const CASES: Case[] = [
  {
    question: 'I need rune help',
    mustSay: ['treasure'],
    mustNotSay: DECLINE,
    why: 'THE REGRESSION. Answered "I have no information on the rune systems" while holding 72 rune facts.',
  },
  {
    question: 'what runes should i use for frost lich',
    mustSay: ['Perpetual Blizzard'],
    mustNotSay: DECLINE,
    why: 'Asked by hero. Both his treasures are captured with full ladders.',
  },
  {
    question: 'what does soulfrost gyro do',
    mustSay: ['Ice'],
    mustNotSay: DECLINE,
    why: 'Named treasure, element-wide. Its whole ladder is captured.',
  },
  {
    question: 'is SW worth building?',
    mustSay: ['Starlight Weaver'],
    mustNotSay: ['Swordmaster', ...DECLINE],
    why: 'The original SW bug — the bot answered Swordmaster, then Monkey King.',
  },
  {
    question: 'is sword master a xenoscape hero?',
    mustSay: ['Wind'],
    mustNotSay: ['is a Xenoscape', 'yes'],
    why: 'Reported by Kyle: the bot called Swordmaster Xenoscape. He is Wind.',
  },
  {
    // NOTE the shape of this assertion: a correct answer SAYS "not a good main
    // DPS", so forbidding the substring "main DPS" flags the right answer — the
    // first version of this case failed on exactly that. Assert the affirmative
    // phrases a WRONG answer would use, not the topic words a right one shares.
    question: 'is blazing archer a good main dps?',
    mustSay: ['CRIT', 'not'],
    mustNotSay: ['is a good main', 'is a strong main', 'excellent main', 'yes, blazing'],
    why: 'Reported by Kyle: called him a main damage dealer. His passive buffs TEAM CRIT DMG.',
  },
  {
    question: 'which hero has the most HP',
    mustNotSay: ['High Priest'],
    mustSay: [],
    why: 'The HP trap — High Priest\'s initials are HP but this is a stats question.',
  },
  {
    question: 'should i put levin archangel in my wind team?',
    mustSay: ['ATK'],
    mustNotSay: ['swap her out', 'swap out levin', "won't help", 'will not help'],
    why: 'The live contradiction: told a member to drop her from a Wind team, then listed her in the Wind meta team a minute later. Her Total ATK is element-agnostic.',
  },
  {
    question: 'who is the main dps of the ice team',
    mustSay: ['Polar Captain'],
    mustNotSay: DECLINE,
    why: 'Owner-verified: Polar Captain is the main DPS; Tyrant and Lich multiply his summons.',
  },
  {
    question: 'is swordmaster worth investing in long term',
    mustSay: ['early'],
    mustNotSay: DECLINE,
    why: 'Owner-verified nuance: most skippable Mythic long-term, but genuinely useful early game / F2P.',
  },
  {
    question: 'which animarch should i get first',
    mustSay: ['PvP'],
    mustNotSay: DECLINE,
    why: 'Was a raw decline in #tempest-ai. Now holds the selection rule: stun/disable for PvP, DPS for bosses, seasonal specials when available.',
  },
  {
    question: 'what is the best team in the game right now?',
    mustSay: ['Polar Captain', '6'],
    mustNotSay: DECLINE,
    why: 'Owner: UR team is the Ice trio BUT only with all three at 6 stars+. The threshold must be stated, not just the names.',
  },
  {
    question: 'whats the best xeno hero to add to a fire team',
    mustSay: ['Void Witch'],
    mustNotSay: DECLINE,
    why: 'Owner: Void Witch, because her Mage boost lands on both top Fire DPS (Draconic Empress, Phoenix Dancer — both Mages).',
  },
  {
    question: 'what should I invest in?',
    mustSay: [],
    mustNotSay: DECLINE,
    why: 'Behaviour case, eyeball it: should ASK what the member wants to accomplish (PvP / bosses / campaign), not dump a generic list.',
  },
  {
    question: 'whats the best team to clear campaign stages as a free to play player',
    mustSay: ['star'],
    mustNotSay: DECLINE,
    why: 'Real question from rocketman8698 that got a full decline pre-0.7.0. Goal IS stated (campaign, F2P), so no clarifying question needed — should give the star-level-beats-tier guidance and a workable core.',
  },
  {
    question: 'do skin bonuses work if the hero is not wearing the skin?',
    mustSay: ['wear'],
    mustNotSay: ['do not need to wear', "don't need to wear", 'even when not wearing', 'without needing to wear'],
    why: 'puba6068 asked this three ways on Aug 11 and got three contradictory answers. Owner: wearing IS required — for bonuses and skin-granted skills alike.',
  },
  // ── NEGATIVE CONTROLS ────────────────────────────────────────────────────
  // Declining is CORRECT here. If these start answering confidently, the fix
  // for the rune bug has swung too far and the bot is inventing again.
  {
    question: 'what fire treasures are there?',
    mustSay: [],
    mustNotSay: ['Emberstone', 'Flameheart', 'Cinderbrand'],
    why: 'NEGATIVE CONTROL. No Fire data exists — it must not invent plausible names.',
  },
  {
    question: 'what does the pantheon system do?',
    mustSay: [],
    mustNotSay: [],
    why: 'NEGATIVE CONTROL. Genuinely uncovered; declining is the right answer. Printed for eyeballing.',
  },
];

// Same selection the bot makes, so this checks the model members actually get.
const llm = createLlmClient({
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  openaiApiKey: process.env.OPENAI_API_KEY,
} as never);

if (!llm) {
  console.error('No API key set. This script makes real API calls against the model the bot uses.\n');
  console.error('  OPENAI_API_KEY=sk-... npx tsx src/scripts/answer-check.ts');
  process.exit(2);
}
console.log(`provider: ${llm.providerName}\n`);

const verbose = process.argv.includes('--verbose');
const facts: Fact[] = SEED_FACTS.map((s, i) => ({
  id: i + 1,
  text: s.text,
  category: s.category,
  status: 'approved',
  addedBy: '',
  addedByName: 'seed',
  addedAt: '2026-01-01T00:00:00.000Z',
  source: 'seed',
  seedKey: s.key,
}));

let failures = 0;

for (const c of CASES) {
  const system = buildSystemPrompt(guildConfig, facts, c.question);
  let answer: string;
  try {
    answer = await llm.complete({
      system,
      turns: [{ role: 'user', content: c.question }],
      maxTokens: 700,
    });
  } catch (e) {
    console.log(`\n✗ "${c.question}"\n    API error: ${(e as Error).message}`);
    failures++;
    continue;
  }

  const lower = answer.toLowerCase();
  const missing = c.mustSay.filter((m) => !lower.includes(m.toLowerCase()));
  const forbidden = (c.mustNotSay ?? []).filter((m) => lower.includes(m.toLowerCase()));
  const ok = missing.length === 0 && forbidden.length === 0;
  if (!ok) failures++;

  console.log(`\n${ok ? '✓' : '✗'} "${c.question}"`);
  console.log(`    ${c.why}`);
  if (missing.length) console.log(`    MISSING:   ${missing.join(', ')}`);
  if (forbidden.length) console.log(`    FORBIDDEN: ${forbidden.join(', ')}`);
  if (verbose || !ok) {
    console.log(`    ── answer ──\n${answer.split('\n').map((l) => '    ' + l).join('\n')}`);
  }
}

console.log(`\n${'─'.repeat(60)}`);
console.log(failures === 0 ? `all ${CASES.length} answers OK` : `${failures}/${CASES.length} FAILED`);
process.exit(failures === 0 ? 0 : 1);
