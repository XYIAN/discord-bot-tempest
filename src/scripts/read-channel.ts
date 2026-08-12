/**
 * Dump a channel's recent messages as plain text.
 *
 *   npx tsx src/scripts/read-channel.ts                 # tempest-ai, last 40
 *   npx tsx src/scripts/read-channel.ts general 60
 *
 * Reads DISCORD_TOKEN and GUILD_ID from .env. Read-only — it fetches and
 * prints, nothing else.
 *
 * Written after reviewing #tempest-ai by driving the Discord desktop app with
 * screenshots, which is slow, fiddly, and risks typing into somebody's message
 * box. The content is text; fetching it as text is strictly better and makes
 * "go and see how members are actually being answered" a one-line habit rather
 * than a chore.
 */
import { readFileSync } from 'node:fs';

function loadEnv(): Record<string, string> {
  const out: Record<string, string> = { ...(process.env as Record<string, string>) };
  try {
    for (const line of readFileSync('.env', 'utf8').split('\n')) {
      const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (m) out[m[1]!] ??= m[2]!.trim().replace(/^["']|["']$/g, '');
    }
  } catch {
    /* no .env — rely on the environment */
  }
  return out;
}

const env = loadEnv();
const token = env.DISCORD_TOKEN;
const guildId = env.GUILD_ID;
if (!token || !guildId) {
  console.error('DISCORD_TOKEN and GUILD_ID must be set (.env or environment).');
  process.exit(2);
}

const channelName = process.argv[2] ?? 'tempest-ai';
const limit = Number(process.argv[3] ?? 40);

const api = async (path: string): Promise<unknown> => {
  const res = await fetch(`https://discord.com/api/v10${path}`, {
    headers: { Authorization: `Bot ${token}` },
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} on ${path}`);
  return res.json();
};

interface Channel { id: string; name: string; type: number }
interface Msg {
  id: string;
  content: string;
  timestamp: string;
  author: { username: string; bot?: boolean };
  referenced_message?: { content: string; author: { username: string } } | null;
  embeds?: Array<{ title?: string; description?: string }>;
}

const channels = (await api(`/guilds/${guildId}/channels`)) as Channel[];
const channel = channels.find((c) => c.name === channelName);
if (!channel) {
  console.error(`No channel named "${channelName}". Available text channels:`);
  console.error(channels.filter((c) => c.type === 0).map((c) => `  #${c.name}`).join('\n'));
  process.exit(1);
}

const messages = (await api(`/channels/${channel.id}/messages?limit=${Math.min(limit, 100)}`)) as Msg[];

console.log(`#${channel.name} — ${messages.length} most recent, oldest first\n${'═'.repeat(72)}`);
for (const m of [...messages].reverse()) {
  const when = new Date(m.timestamp).toLocaleString('en-US', {
    timeZone: 'America/Los_Angeles',
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  const who = `${m.author.username}${m.author.bot ? ' [BOT]' : ''}`;
  console.log(`\n── ${who} · ${when}`);
  if (m.referenced_message) {
    console.log(`   ↳ replying to ${m.referenced_message.author.username}: "${m.referenced_message.content.slice(0, 90)}"`);
  }
  if (m.content) console.log(m.content);
  for (const e of m.embeds ?? []) {
    if (e.title) console.log(`   [embed] ${e.title}`);
    if (e.description) console.log(e.description);
  }
}
