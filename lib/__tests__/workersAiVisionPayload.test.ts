import { describe, expect, it } from 'vitest';
import {
  buildWorkersAiPayload,
  describeEmptyResult,
  extractResponseText,
} from '@/lib/moderation/image/providers/workersAiVision';

describe('buildWorkersAiPayload', () => {
  it('sends the image as a top-level data URL instead of an image_url content part', () => {
    const payload = buildWorkersAiPayload({ mimeType: 'image/webp', base64: 'AAAA' });

    expect(payload.image).toBe('data:image/webp;base64,AAAA');
    expect(payload.messages).toEqual([
      { role: 'system', content: expect.any(String) },
      { role: 'user', content: expect.any(String) },
    ]);
    // A parts array renders an empty user turn on the llama vision adapter.
    expect(JSON.stringify(payload)).not.toContain('image_url');
  });

  it('keeps the shared JSON contract in the system prompt', () => {
    const payload = buildWorkersAiPayload({ mimeType: 'image/jpeg', base64: 'BBBB' });

    expect(payload.messages[0].content).toContain('safetyAndSpamStatus');
    expect(payload.messages[0].content).toContain('visualEnvironment');
    expect(payload.messages[1].content).toContain('JSON');
    expect(payload.max_tokens).toBeGreaterThan(300);
    expect(payload.temperature).toBeLessThanOrEqual(0.2);
  });
});

describe('extractResponseText', () => {
  it('reads the text-generation and chat reply shapes', () => {
    expect(extractResponseText({ response: '{"a":1}' })).toBe('{"a":1}');
    expect(extractResponseText({ choices: [{ message: { content: '{"b":2}' } }] })).toBe('{"b":2}');
  });

  it('joins array-of-parts content', () => {
    const result = { choices: [{ message: { content: [{ text: '{"c"' }, { text: ':3}' }] } }] };
    expect(extractResponseText(result)).toBe('{"c":3}');
  });

  it('unwraps a nested result or data envelope', () => {
    expect(extractResponseText({ result: { response: '{"d":4}' } })).toBe('{"d":4}');
    expect(extractResponseText({ data: { choices: [{ message: { content: '{"e":5}' } }] } })).toBe(
      '{"e":5}'
    );
  });

  it('returns an empty string when no usable text is present', () => {
    expect(extractResponseText({ response: '' })).toBe('');
    expect(extractResponseText({})).toBe('');
    expect(extractResponseText(null)).toBe('');
    expect(extractResponseText({ result: { response: '   ' } })).toBe('');
  });
});

describe('describeEmptyResult', () => {
  it('reports keys, finish reason, and token count without echoing content', () => {
    const detail = describeEmptyResult({
      response: '',
      tool_calls: [],
      usage: { completion_tokens: 0 },
      choices: [{ finish_reason: 'length' }],
    });

    expect(detail).toContain('keys=response,tool_calls,usage,choices');
    expect(detail).toContain('finish=length');
    expect(detail).toContain('tokens_out=0');
    expect(detail).not.toContain('data:');
  });

  it('handles a non-object result', () => {
    expect(describeEmptyResult(null)).toBe('result null');
    expect(describeEmptyResult(undefined)).toBe('result undefined');
  });
});