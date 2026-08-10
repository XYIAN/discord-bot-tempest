import { SEED_FACTS } from '../../features/ai/seed-facts.js';
import { buildAbbreviationIndex, resolveAbbreviations } from '../../features/ai/abbreviations.js';
import { heroRosterFrom, entityRosterFrom } from '../../features/ai/retrieval.js';

const facts = SEED_FACTS.map(f => ({ seedKey: f.key }));
const roster = heroRosterFrom(facts);
const runes = entityRosterFrom(facts, 'rune-');
console.log('heroes:', roster.length);
console.log('rune identities:', runes.length);
console.log('rune slugs:', runes.slice().sort().join(', '));
const idx = buildAbbreviationIndex(roster);
console.log('UNIQUE:', [...idx.unique.entries()].map(([a,h])=>`${a}=${h}`).sort().join('; '));
console.log('AMBIG:', [...idx.ambiguous.entries()].map(([a,h])=>`${a}=${h.join('|')}`).sort().join('; '));

const probes = [
  'IM NEW WHAT SHOULD I BUILD',
  'do I need a PC for this game',
  'whats the best AA hero',
  'is SR worth pulling',
  'HELP ME WITH MY ICE TEAM',
  'WHO IS BEST DPS',
  'I need rune help',
  'FL (frost lich) is he good and what are the carry rules',
  'my ID is wrong',
  'IS THIS GOOD',
  'CAN I GET A TEAM REC',
  'DR vs CR which is better',
  'WHAT IS THE BEST FIRE TEAM',
  'ANY ADVICE FOR A NEW PLAYER',
];
for (const p of probes) {
  const r = resolveAbbreviations(p, idx);
  if (r.resolved.length || r.ambiguous.length) console.log(JSON.stringify(p), '->', JSON.stringify(r));
}
