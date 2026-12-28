import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentContent } from '@colanode/core';
import {
  isLocalAiConfigured,
  parseLocalAiConfig,
} from '@colanode/server/lib/config/local-ai';
import {
  allocateContextBudgets,
  buildChatCompletionsUrl,
  buildNoteSnippet,
  callLlm,
  countUncheckedTasks,
  detectQueryIntent,
  escapeNoteBody,
  escapeNoteTitle,
  extractDocumentTextFast,
  LocalAiService,
  parseRouterIndices,
  resolveHealthUrl,
  resolveLanguage,
  scoreNote,
  stripThinkBlocks,
  tokenizeQuery,
} from '@colanode/server/lib/local-ai';

describe('parseLocalAiConfig', () => {
  it('uses defaults when config and env are omitted or blank', () => {
    const parsed = parseLocalAiConfig(undefined, {
      LOCAL_AI_ENABLED: '',
      LOCAL_AI_BASE_URL: '   ',
      LOCAL_AI_MODEL: '',
      LOCAL_AI_HEALTH_PATH: '   ',
      LOCAL_AI_CONCURRENCY: '',
      LOCAL_AI_TIMEOUT_MS: '',
    });

    expect(parsed).toEqual({
      enabled: false,
      baseUrl: '',
      model: '',
      apiKey: '',
      healthPath: '/health',
      concurrency: 1,
      timeoutMs: 90000,
      maxContextChars: 12000,
      maxQueueSize: 10,
      maxJobsPerUser: 2,
      maxTokens: 1536,
      maxSources: 5,
      maxImages: 3,
      imageMaxEdge: 1024,
      imageQuality: 80,
    });
  });

  it('falls back to process.env when config.json omits localAi', () => {
    const parsed = parseLocalAiConfig(undefined, {
      LOCAL_AI_ENABLED: 'true',
      LOCAL_AI_BASE_URL: 'http://192.168.1.100:8080/v1',
      LOCAL_AI_MODEL: 'test-model',
      LOCAL_AI_API_KEY: 'secret-key',
      LOCAL_AI_HEALTH_PATH: 'none',
      LOCAL_AI_CONCURRENCY: '3',
      LOCAL_AI_TIMEOUT_MS: '60000',
      LOCAL_AI_MAX_CONTEXT_CHARS: '8000',
      LOCAL_AI_MAX_QUEUE_SIZE: '20',
      LOCAL_AI_MAX_JOBS_PER_USER: '4',
      LOCAL_AI_MAX_TOKENS: '1024',
      LOCAL_AI_MAX_SOURCES: '7',
    });

    expect(parsed.enabled).toBe(true);
    expect(parsed.baseUrl).toBe('http://192.168.1.100:8080/v1');
    expect(parsed.model).toBe('test-model');
    expect(parsed.apiKey).toBe('secret-key');
    expect(parsed.healthPath).toBe('none');
    expect(parsed.concurrency).toBe(3);
    expect(parsed.timeoutMs).toBe(60000);
    expect(parsed.maxContextChars).toBe(8000);
    expect(parsed.maxQueueSize).toBe(20);
    expect(parsed.maxJobsPerUser).toBe(4);
    expect(parsed.maxTokens).toBe(1024);
    expect(parsed.maxSources).toBe(7);
    expect(isLocalAiConfigured(parsed)).toBe(true);
  });

  it('prefers config.json values and resolves env:// references over env fallback', () => {
    const key = 'TEST_LOCAL_AI_URL_REF';
    process.env[key] = 'https://api.openai.com/v1';
    try {
      const parsed = parseLocalAiConfig(
        {
          enabled: true,
          baseUrl: `env://${key}`,
          model: 'gpt-4o-mini',
          concurrency: 4,
        },
        {
          LOCAL_AI_ENABLED: 'false',
          LOCAL_AI_BASE_URL: 'http://localhost:8080/v1',
          LOCAL_AI_MODEL: 'fallback-model',
          LOCAL_AI_CONCURRENCY: '1',
        }
      );

      expect(parsed.enabled).toBe(true);
      expect(parsed.baseUrl).toBe('https://api.openai.com/v1');
      expect(parsed.model).toBe('gpt-4o-mini');
      expect(parsed.concurrency).toBe(4);
    } finally {
      delete process.env[key];
    }
  });

  it('reports invalid or incomplete enabled configs as not configured', () => {
    expect(
      isLocalAiConfigured(
        parseLocalAiConfig({ enabled: true, baseUrl: '', model: 'm' }, {})
      )
    ).toBe(false);
    expect(
      isLocalAiConfigured(
        parseLocalAiConfig(
          { enabled: true, baseUrl: 'not-a-url', model: 'm' },
          {}
        )
      )
    ).toBe(false);
    expect(
      isLocalAiConfigured(
        parseLocalAiConfig(
          { enabled: true, baseUrl: 'ftp://host/v1', model: 'm' },
          {}
        )
      )
    ).toBe(false);
    expect(
      isLocalAiConfigured(
        parseLocalAiConfig(
          { enabled: true, baseUrl: 'http://localhost:8080/v1', model: '' },
          {}
        )
      )
    ).toBe(false);
  });
});

describe('extractDocumentTextFast', () => {
  it('extracts nested blocks in fractional index order and handles cycles safely', () => {
    const content: DocumentContent = {
      type: 'rich_text',
      blocks: {
        b2: {
          id: 'b2',
          type: 'paragraph',
          parentId: 'page-1',
          index: 'b',
          content: [{ type: 'text', text: 'Second paragraph' }],
        },
        b1: {
          id: 'b1',
          type: 'heading1',
          parentId: 'page-1',
          index: 'a',
          content: [{ type: 'text', text: 'First heading' }],
        },
        c1: {
          id: 'c1',
          type: 'paragraph',
          parentId: 'b1',
          index: 'a',
          content: [{ type: 'text', text: 'Nested child' }],
        },
        cyc: {
          id: 'cyc',
          type: 'paragraph',
          parentId: 'cyc',
          index: 'c',
          content: [{ type: 'text', text: 'Unreachable cycle' }],
        },
      },
    };

    expect(extractDocumentTextFast('page-1', content)).toBe(
      'First heading\nNested child\nSecond paragraph'
    );
    expect(extractDocumentTextFast('page-1', null)).toBe('');
  });

  it('prefixes taskItem blocks with [ ] / [x] and counts unchecked tasks', () => {
    const content: DocumentContent = {
      type: 'rich_text',
      blocks: {
        tl: {
          id: 'tl',
          type: 'taskList',
          parentId: 'page-1',
          index: 'a',
          content: [],
        },
        t1: {
          id: 't1',
          type: 'taskItem',
          parentId: 'tl',
          index: 'a',
          attrs: { checked: false },
        },
        p1: {
          id: 'p1',
          type: 'paragraph',
          parentId: 't1',
          index: 'a',
          content: [{ type: 'text', text: 'Ship database backup' }],
        },
        t2: {
          id: 't2',
          type: 'taskItem',
          parentId: 'tl',
          index: 'b',
          attrs: { checked: true },
        },
        p2: {
          id: 'p2',
          type: 'paragraph',
          parentId: 't2',
          index: 'a',
          content: [{ type: 'text', text: 'Rotate SSH keys' }],
        },
      },
    };

    const extracted = extractDocumentTextFast('page-1', content);
    expect(extracted).toBe('[ ] Ship database backup\n[x] Rotate SSH keys');
    expect(countUncheckedTasks(content, extracted)).toBe(1);
    expect(countUncheckedTasks(null, '- [ ] Plain markdown task')).toBe(1);
  });
});

describe('query intent detection', () => {
  it('classifies task, overview, and specific queries accurately', () => {
    expect(detectQueryIntent('幫我整理今天要做甚麼事')).toBe('task');
    expect(detectQueryIntent('What are my pending tasks today?')).toBe('task');
    expect(detectQueryIntent('幫我摘要最近的筆記')).toBe('overview');
    expect(detectQueryIntent('Give me an overview of my notes')).toBe(
      'overview'
    );
    expect(detectQueryIntent('OBSIDIAN_VIPER_9421')).toBe('specific');
  });
});

describe('CJK + English tokenization, scoring, snippets, and budgets', () => {
  it('generates CJK bigrams and mixed English tokens while filtering stop words', () => {
    const tokens = tokenizeQuery('請問我的部署流程和 Kubernetes 設定是什麼？');
    expect(tokens).toContain('kubernetes');
    expect(tokens).toContain('部署');
    expect(tokens).toContain('署流');
    expect(tokens).toContain('流程');
    expect(tokens).toContain('設定');
    expect(tokens).not.toContain('請問');
    expect(tokens).not.toContain('什麼');
    expect(tokens).not.toContain('我的');
  });

  it('weights title matches 3x higher than body matches', () => {
    const tokens = tokenizeQuery('deployment');
    const titleScore = scoreNote('Deployment Checklist', 'General notes', tokens);
    const bodyScore = scoreNote('General notes', 'Deployment steps here', tokens);
    expect(titleScore).toBe(3);
    expect(bodyScore).toBe(1);
    expect(titleScore).toBeGreaterThan(bodyScore);
  });

  it('centers snippet windows around keyword hits and falls back to head truncation', () => {
    const body = `${'A'.repeat(200)} IMPORTANT_KEY ${'B'.repeat(200)}`;
    const hitSnippet = buildNoteSnippet(body, ['important_key'], 80);
    expect(hitSnippet).toContain('IMPORTANT_KEY');
    expect(hitSnippet.length).toBeLessThanOrEqual(80);
    expect(hitSnippet.startsWith('...')).toBe(true);
    expect(hitSnippet.endsWith('...')).toBe(true);

    const headSnippet = buildNoteSnippet(body, ['nonexistent'], 60);
    expect(headSnippet.startsWith('AAAA')).toBe(true);
    expect(headSnippet.endsWith('...')).toBe(true);
    expect(headSnippet.length).toBeLessThanOrEqual(60);
  });

  it('prioritizes main page budget when includeSubpages is enabled', () => {
    const budgets = allocateContextBudgets([1000, 1000, 1000], 1000, true);
    expect(budgets[0]).toBeGreaterThanOrEqual(600);
    expect(budgets.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1000);

    const balanced = allocateContextBudgets([100, 900, 900], 1000, false);
    expect(balanced[0]).toBe(100);
    expect(balanced[1]).toBe(450);
    expect(balanced[2]).toBe(450);
  });
});

describe('escaping, think stripping, URLs, and callLlm', () => {
  it('escapes closing note tags and title attributes', () => {
    expect(escapeNoteBody('hello </NOTE> world </note >')).toBe(
      'hello <\\/note> world <\\/note>'
    );
    expect(escapeNoteTitle('Title "with" <tags>\nand newline')).toBe(
      'Title &quot;with&quot; &lt;tags&gt; and newline'
    );
    expect(stripThinkBlocks('<think>internal reasoning</think>\nFinal answer')).toBe(
      'Final answer'
    );
  });

  it('preserves subpaths when building chat completions URL and resolves health URLs', () => {
    expect(
      buildChatCompletionsUrl(
        'https://generativelanguage.googleapis.com/v1beta/openai'
      )
    ).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
    );
    expect(buildChatCompletionsUrl('http://192.168.1.100:8080/v1///')).toBe(
      'http://192.168.1.100:8080/v1/chat/completions'
    );
    expect(resolveHealthUrl('http://192.168.1.100:8080/v1', '/health')).toBe(
      'http://192.168.1.100:8080/health'
    );
    expect(resolveHealthUrl('http://192.168.1.100:11434/v1', '/v1/models')).toBe(
      'http://192.168.1.100:11434/v1/models'
    );
    expect(resolveHealthUrl('http://192.168.1.100:8080/v1', 'models')).toBe(
      'http://192.168.1.100:8080/v1/models'
    );
  });

  it('resolves language labels and falls back to Accept-Language then en', () => {
    expect(resolveLanguage('zh-TW')).toEqual({
      locale: 'zh-TW',
      targetLanguage: 'Traditional Chinese (繁體中文)',
      isTraditionalChinese: true,
    });
    expect(resolveLanguage('ja', '日本語')).toEqual({
      locale: 'ja',
      targetLanguage: '日本語 (ja)',
      isTraditionalChinese: false,
    });
    expect(
      resolveLanguage(undefined, undefined, 'zh-Hant-TW,zh;q=0.9')
    ).toEqual({
      locale: 'zh-Hant-TW',
      targetLanguage: 'Traditional Chinese (繁體中文)',
      isTraditionalChinese: true,
    });
    expect(resolveLanguage()).toEqual({
      locale: 'en',
      targetLanguage: 'English',
      isTraditionalChinese: false,
    });
    expect(
      resolveLanguage('en', 'English', undefined, '幫我整理今天要做甚麼事')
    ).toEqual({
      locale: 'zh-TW',
      targetLanguage: 'Traditional Chinese (繁體中文)',
      isTraditionalChinese: true,
    });
    expect(
      resolveLanguage('en', 'English', undefined, 'What is the plan?')
    ).toEqual({
      locale: 'en',
      targetLanguage: 'English',
      isTraditionalChinese: false,
    });
  });

  it('omits Authorization header when apiKey is empty and includes Bearer when set', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '<think>hmm</think>Answer [1]' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const noKeyConfig = parseLocalAiConfig(
      {
        enabled: true,
        baseUrl: 'http://192.168.1.100:8080/v1',
        model: 'test-model',
        apiKey: '',
      },
      {}
    );

    const answer1 = await callLlm({
      config: noKeyConfig,
      systemPrompt: 'sys',
      userPrompt: 'usr',
      signal: new AbortController().signal,
      fetchFn: fetchMock,
    });
    expect(answer1).toBe('Answer [1]');
    const firstHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<
      string,
      string
    >;
    expect(firstHeaders.Authorization).toBeUndefined();

    const withKeyConfig = parseLocalAiConfig(
      {
        enabled: true,
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        apiKey: 'sk-test-123',
      },
      {}
    );
    await callLlm({
      config: withKeyConfig,
      systemPrompt: 'sys',
      userPrompt: 'usr',
      signal: new AbortController().signal,
      fetchFn: fetchMock,
    });
    const secondHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<
      string,
      string
    >;
    expect(secondHeaders.Authorization).toBe('Bearer sk-test-123');
  });

  it('parses title router indices and sends multimodal image_url payloads when images are attached', async () => {
    expect(parseRouterIndices('[2, 5, 2, 99, 0]', 6, 3)).toEqual([1, 4]);
    expect(parseRouterIndices('```json\n[3, 1]\n```', 5, 5)).toEqual([2, 0]);
    expect(parseRouterIndices('[]', 5, 5)).toEqual([]);
    expect(parseRouterIndices('Select 4 and 2', 5, 2)).toEqual([3, 1]);

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Image shows a green badge [1]' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const cfg = parseLocalAiConfig(
      {
        enabled: true,
        baseUrl: 'http://192.168.1.100:8080/v1',
        model: 'vision-model',
      },
      {}
    );

    await callLlm({
      config: cfg,
      systemPrompt: 'sys',
      userPrompt: 'What is in the image?',
      images: [{ dataUrl: 'data:image/jpeg;base64,AAAA' }],
      signal: new AbortController().signal,
      fetchFn: fetchMock,
    });

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? '{}')) as {
      messages: Array<{ content: unknown }>;
    };
    expect(Array.isArray(body.messages[1]?.content)).toBe(true);
    expect(body.messages[1]?.content).toEqual([
      { type: 'text', text: 'What is in the image?' },
      {
        type: 'image_url',
        image_url: { url: 'data:image/jpeg;base64,AAAA' },
      },
    ]);
  });
});

describe('LocalAiService health check caching', () => {
  const service = new LocalAiService();

  afterEach(() => {
    service.resetForTesting();
    vi.useRealTimers();
  });

  it('handles disabled, healthPath=none, /v1/models with API key, and asymmetric TTL', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>();

    service.configureForTesting({
      config: parseLocalAiConfig({ enabled: false }, {}),
      fetchFn: fetchMock,
    });
    expect(await service.getStatus()).toEqual({
      enabled: false,
      available: false,
      reason: 'disabled',
      queueLength: 0,
      maxImages: 3,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    service.configureForTesting({
      config: parseLocalAiConfig(
        {
          enabled: true,
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
          healthPath: 'none',
        },
        {}
      ),
      fetchFn: fetchMock,
    });
    expect(await service.getStatus()).toEqual({
      enabled: true,
      available: true,
      reason: null,
      queueLength: 0,
      maxImages: 3,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(new Response('ok', { status: 200 }));
    service.configureForTesting({
      config: parseLocalAiConfig(
        {
          enabled: true,
          baseUrl: 'http://192.168.1.100:8080/v1',
          model: 'local-model',
          apiKey: 'local-secret',
          healthPath: '/v1/models',
        },
        {}
      ),
      fetchFn: fetchMock,
    });

    expect((await service.getStatus()).available).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const probeCall = fetchMock.mock.calls[0]!;
    expect(probeCall[0]).toBe('http://192.168.1.100:8080/v1/models');
    expect(
      (probeCall[1]?.headers as Record<string, string>).Authorization
    ).toBe('Bearer local-secret');

    vi.advanceTimersByTime(19_000);
    expect((await service.getStatus()).available).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(new Response('down', { status: 503 }));
    vi.advanceTimersByTime(2_000);
    expect(await service.getStatus()).toEqual({
      enabled: true,
      available: false,
      reason: 'offline',
      queueLength: 0,
      maxImages: 3,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(4_000);
    expect((await service.getStatus()).available).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockResolvedValueOnce(new Response('ok', { status: 200 }));
    vi.advanceTimersByTime(2_000);
    expect((await service.getStatus()).available).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
