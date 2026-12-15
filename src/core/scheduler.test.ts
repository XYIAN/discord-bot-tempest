import { Cron } from 'croner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guildConfig } from '../config/guild.js';
import { Scheduler } from './scheduler.js';
import type { BotContext, FeatureModule } from './types.js';

/**
 * The scheduler is a thin wrapper, so these tests pin the two things a croner
 * upgrade could silently change: when a timezone-aware expression fires in UTC
 * (across a DST boundary), and that the wrapper's options still mean what the
 * jobs rely on — one failing job is logged, not thrown.
 */

const { hour, timezone } = guildConfig.dailyReset;
const RESET_CRON = `0 ${hour} * * *`;

function fakeContext() {
  const lines: { level: string; message: string }[] = [];
  const logger = {
    debug: (message: string) => lines.push({ level: 'debug', message }),
    info: (message: string) => lines.push({ level: 'info', message }),
    warn: (message: string) => lines.push({ level: 'warn', message }),
    error: (message: string) => lines.push({ level: 'error', message }),
    child: () => logger,
  };
  return { ctx: { logger } as unknown as BotContext, lines };
}

function localHour(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).format(date);
}

describe('daily reset cron expression', () => {
  const expected = `${String(hour).padStart(2, '0')}:00`;

  it('fires at the reset hour in the reset timezone in winter and in summer', () => {
    const cron = new Cron(RESET_CRON, { timezone, paused: true });
    const winter = cron.nextRun(new Date('2026-01-15T00:00:00Z'));
    const summer = cron.nextRun(new Date('2026-07-15T00:00:00Z'));
    expect(winter && localHour(winter)).toBe(expected);
    expect(summer && localHour(summer)).toBe(expected);
    cron.stop();
  });

  it('moves by one hour in UTC across the DST change, not in local time', () => {
    const cron = new Cron(RESET_CRON, { timezone, paused: true });
    const winter = cron.nextRun(new Date('2026-01-15T00:00:00Z'));
    const summer = cron.nextRun(new Date('2026-07-15T00:00:00Z'));
    // America/Los_Angeles is UTC-8 in January and UTC-7 in July.
    expect(winter?.getUTCHours()).toBe((hour + 8) % 24);
    expect(summer?.getUTCHours()).toBe((hour + 7) % 24);
    cron.stop();
  });
});

describe('Scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // One minute before 09:00 PST on a Saturday.
    vi.setSystemTime(new Date('2026-01-10T16:59:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('registers every job and logs its next run', () => {
    const { ctx, lines } = fakeContext();
    const mod: FeatureModule = {
      name: 'demo',
      jobs: [{ name: 'tick', cron: '0 9 * * *', timezone: 'America/Los_Angeles', run: async () => {} }],
    };
    const scheduler = new Scheduler([mod], ctx);
    scheduler.start();
    scheduler.stop();

    expect(scheduler.jobs()).toHaveLength(1);
    expect(lines.map((l) => l.message)).toContain(
      'Scheduled demo:tick (0 9 * * * America/Los_Angeles), next run 2026-01-10T17:00:00.000Z',
    );
  });

  it('runs a job when its time arrives, and not before', async () => {
    const { ctx } = fakeContext();
    const run = vi.fn(async () => {});
    const scheduler = new Scheduler(
      [{ name: 'demo', jobs: [{ name: 'tick', cron: '0 9 * * *', timezone: 'America/Los_Angeles', run }] }],
      ctx,
    );
    scheduler.start();

    await vi.advanceTimersByTimeAsync(30_000);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(ctx);

    scheduler.stop();
  });

  it('logs a failing job instead of throwing, and keeps the other job running', async () => {
    const { ctx, lines } = fakeContext();
    const healthy = vi.fn(async () => {});
    const scheduler = new Scheduler(
      [
        {
          name: 'demo',
          jobs: [
            { name: 'broken', cron: '0 17 * * *', run: async () => Promise.reject(new Error('boom')) },
            { name: 'healthy', cron: '0 17 * * *', run: healthy },
          ],
        },
      ],
      ctx,
    );
    scheduler.start();
    await vi.advanceTimersByTimeAsync(61_000);
    scheduler.stop();

    expect(healthy).toHaveBeenCalledTimes(1);
    expect(lines.filter((l) => l.level === 'error').map((l) => l.message)).toEqual(['Job demo:broken failed']);
  });

  it('stop() cancels pending runs', async () => {
    const { ctx } = fakeContext();
    const run = vi.fn(async () => {});
    const scheduler = new Scheduler([{ name: 'demo', jobs: [{ name: 'tick', cron: '0 17 * * *', run }] }], ctx);
    scheduler.start();
    scheduler.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(run).not.toHaveBeenCalled();
  });
});
