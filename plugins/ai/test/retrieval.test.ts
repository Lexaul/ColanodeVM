import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { ColanodePluginClient } from '../src/colanode-client.js';
import {
  buildChatCompletionsUrl,
  parseRouterIndices,
  resolveHealthUrl,
  stripThinkBlocks,
} from '../src/llm.js';
import {
  countUncheckedTasks,
  detectQueryIntent,
  escapeNoteBody,
  escapeNoteTitle,
  loadAndCompressPageImages,
  resolveLanguage,
  tokenizeQuery,
} from '../src/retrieval.js';

describe('plugins/ai retrieval & LLM helpers', () => {
  it('detects task, overview, and specific query intents', () => {
    expect(detectQueryIntent('幫我整理今天要做甚麼事')).toBe('task');
    expect(detectQueryIntent("What is today's checklist?")).toBe('task');
    expect(detectQueryIntent('Summarize my recent notes')).toBe('overview');
    expect(detectQueryIntent('這個Workspace底下有哪些資料')).toBe('overview');
    expect(detectQueryIntent('What is in this workspace?')).toBe('overview');
    expect(detectQueryIntent('Project Orchid budget')).toBe('specific');
  });

  it('tokenizes CJK 2-grams and English terms cleanly', () => {
    const tokens = tokenizeQuery('請問 Project Alpha 的搶蛋進度？');
    expect(tokens).toContain('project');
    expect(tokens).toContain('alpha');
    expect(tokens).toContain('搶蛋');
    expect(tokens).toContain('進度');
  });

  it('counts unchecked tasks in both plain and markdown styles', () => {
    expect(countUncheckedTasks('[ ] Task A\n[x] Done\n- [ ] Task B')).toBe(2);
  });

  it('joins OpenAI-compatible URLs without dropping subpaths', () => {
    expect(
      buildChatCompletionsUrl('https://generativelanguage.googleapis.com/v1beta/openai/')
    ).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    expect(resolveHealthUrl('http://llm:8080/v1', '/health')).toBe('http://llm:8080/health');
  });

  it('parses router indices, strips think blocks, and escapes note XML', () => {
    expect(parseRouterIndices('[3, 1, 99, 1]', 5, 3)).toEqual([2, 0]);
    expect(stripThinkBlocks('<think>reasoning</think>Final answer')).toBe('Final answer');
    expect(escapeNoteTitle('A "B" <note>')).toBe('A &quot;B&quot; &lt;note&gt;');
    expect(escapeNoteBody('hello </note> world')).toBe('hello <\\/note> world');
  });

  it('matches Traditional Chinese reply when user asks in Han script under en UI', () => {
    const lang = resolveLanguage('en', '請幫我整理重點');
    expect(lang.isTraditionalChinese).toBe(true);
    expect(lang.locale).toBe('zh-TW');
  });

  it('downloads and compresses PNG image to resized JPEG data URL via sharp', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 1200,
        height: 800,
        channels: 4,
        background: { r: 220, g: 30, b: 30, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/pages/p1/files')) {
        return new Response(
          JSON.stringify({
            files: [
              {
                id: 'f1',
                name: 'red.png',
                originalName: 'red.png',
                subtype: 'image',
                mimeType: 'image/png',
                extension: '.png',
                size: pngBuffer.byteLength,
                createdAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.endsWith('/files/f1/content')) {
        return new Response(new Uint8Array(pngBuffer), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }

      return new Response('not found', { status: 404 });
    };

    const client = new ColanodePluginClient({
      apiUrl: 'http://colanode.test/plugin-api/v1',
      token: 'cnp_test',
      fetchFn: mockFetch,
    });

    const controller = new AbortController();
    const images = await loadAndCompressPageImages({
      client,
      pageIds: ['p1'],
      maxImages: 3,
      imageMaxEdge: 512,
      imageQuality: 80,
      signal: controller.signal,
    });

    expect(images).toHaveLength(1);
    expect(images[0]!.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
    const decoded = Buffer.from(
      images[0]!.dataUrl.replace('data:image/jpeg;base64,', ''),
      'base64'
    );
    const meta = await sharp(decoded).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(512);
  });
});
