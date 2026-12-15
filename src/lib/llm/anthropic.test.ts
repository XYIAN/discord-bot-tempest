import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnthropicClient } from './anthropic.js';

/**
 * Drives the real SDK against a stubbed fetch, so an SDK upgrade that changes
 * the request it builds or the response it accepts fails here, offline. It
 * cannot tell us what the live API answers; src/scripts/answer-check.ts does.
 */

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function stubApi(response: Record<string, unknown>): Captured[] {
  const calls: Captured[] = [];
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input instanceof Request ? input.url : input),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  return calls;
}

function message(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'test-model',
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: 'text', text: 'ok' }],
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createAnthropicClient', () => {
  it('reports the provider and model it was built with', () => {
    const client = createAnthropicClient('test-key', 'test-model');
    expect(client.providerName).toBe('anthropic:test-model');
    expect(client.supportsImages).toBe(true);
  });

  it('sends system, token limit, low effort and text turns to the Messages API', async () => {
    const calls = stubApi(message({}));
    const client = createAnthropicClient('test-key', 'test-model');

    await client.complete({
      system: 'You are Tempest AI.',
      maxTokens: 321,
      turns: [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hi' },
        { role: 'user', content: 'is SW good?' },
      ],
    });

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    // endsWith, not an exact path: ANTHROPIC_BASE_URL in a developer's shell may add a prefix.
    expect(new URL(call.url).pathname.endsWith('/v1/messages')).toBe(true);
    // SDK 1.x sends the key as a bearer token and pins the API version.
    expect(call.headers.get('authorization')).toBe('Bearer test-key');
    expect(call.headers.get('anthropic-version')).toBe('2026-10-21');
    expect(call.body).toMatchObject({
      model: 'test-model',
      max_tokens: 321,
      system: 'You are Tempest AI.',
      output_config: { effort: 'low' },
      messages: [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hi' },
        { role: 'user', content: 'is SW good?' },
      ],
    });
  });

  it('sends a screenshot as a base64 image block next to the question', async () => {
    const calls = stubApi(message({}));
    const client = createAnthropicClient('test-key', 'test-model');

    await client.complete({
      system: 's',
      maxTokens: 10,
      turns: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'what rune is this?' },
            { type: 'image', mediaType: 'image/png', data: 'QUJD' },
          ],
        },
      ],
    });

    expect(calls[0]!.body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'what rune is this?' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
        ],
      },
    ]);
  });

  it('joins text blocks and ignores other block types', async () => {
    stubApi(
      message({
        content: [
          { type: 'thinking', thinking: 'hmm', signature: 'sig' },
          { type: 'text', text: ' First. ' },
          { type: 'text', text: 'Second.' },
        ],
      }),
    );
    const client = createAnthropicClient('test-key', 'test-model');
    const answer = await client.complete({ system: 's', maxTokens: 10, turns: [{ role: 'user', content: 'q' }] });
    expect(answer).toBe('First. \nSecond.');
  });

  it('answers a refusal with a fixed line instead of an empty message', async () => {
    stubApi(message({ stop_reason: 'refusal', content: [] }));
    const client = createAnthropicClient('test-key', 'test-model');
    const answer = await client.complete({ system: 's', maxTokens: 10, turns: [{ role: 'user', content: 'q' }] });
    expect(answer).toBe("I can't help with that one.");
  });
});
