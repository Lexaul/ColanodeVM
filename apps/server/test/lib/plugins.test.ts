import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PLUGIN_SANDBOX,
  pluginManifestSchema,
  validatePluginSandbox,
} from '@colanode/core';
import {
  buildPluginTargetUrl,
  extractDocumentPlainText,
  parseWorkspacePluginSettings,
} from '@colanode/server/lib/plugins';

describe('plugin manifest & sandbox validation', () => {
  it('accepts valid manifests and applies defaults', () => {
    const parsed = pluginManifestSchema.safeParse({
      id: 'hello-plugin',
      name: 'Hello Plugin',
      version: '1.0.0',
      scopes: ['pages:read'],
      ui: {
        panelPath: '/panel',
      },
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.icon).toBe('puzzle');
      expect(parsed.data.healthPath).toBe('/health');
      expect(parsed.data.ui?.slot).toBe('sidebar');
    }
  });

  it('rejects invalid plugin ids and unsafe paths', () => {
    expect(
      pluginManifestSchema.safeParse({
        id: 'Bad Plugin!',
        name: 'Bad',
        version: '1.0.0',
      }).success
    ).toBe(false);

    expect(
      pluginManifestSchema.safeParse({
        id: 'bad-path',
        name: 'Bad Path',
        version: '1.0.0',
        ui: {
          panelPath: '/../secret',
        },
      }).success
    ).toBe(false);

    expect(
      pluginManifestSchema.safeParse({
        id: 'bad-health',
        name: 'Bad Health',
        version: '1.0.0',
        healthPath: '//evil.example/health',
      }).success
    ).toBe(false);
  });

  it('validates iframe sandbox tokens strictly', () => {
    expect(validatePluginSandbox(undefined)).toEqual({
      valid: true,
      value: DEFAULT_PLUGIN_SANDBOX,
    });

    expect(validatePluginSandbox('allow-scripts allow-forms allow-scripts')).toEqual({
      valid: true,
      value: 'allow-scripts allow-forms',
    });

    const sameOrigin = validatePluginSandbox('allow-scripts allow-same-origin');
    expect(sameOrigin.valid).toBe(false);
    if (!sameOrigin.valid) {
      expect(sameOrigin.invalidTokens).toEqual(['allow-same-origin']);
    }

    const topNav = validatePluginSandbox('allow-top-navigation');
    expect(topNav.valid).toBe(false);
  });
});

describe('plugin proxy URL builder', () => {
  it('builds safe target URLs preserving base path and query string', () => {
    const url = buildPluginTargetUrl(
      'http://plugin:8090/base/',
      'api/items',
      'limit=10&cursor=abc'
    );

    expect(url?.toString()).toBe('http://plugin:8090/base/api/items?limit=10&cursor=abc');
  });

  it('rejects traversal, encoded traversal, backslashes, and cross-origin hijack', () => {
    expect(buildPluginTargetUrl('http://plugin:8090', '../admin', '')).toBeNull();
    expect(buildPluginTargetUrl('http://plugin:8090', '%2e%2e/admin', '')).toBeNull();
    expect(buildPluginTargetUrl('http://plugin:8090', 'a\\b', '')).toBeNull();
    expect(buildPluginTargetUrl('http://plugin:8090', '//evil.example/x', '')).toBeNull();
    expect(buildPluginTargetUrl('http://plugin:8090', 'http://evil.example/x', '')).toBeNull();
  });
});

describe('workspace plugin settings parser', () => {
  it('parses null, string JSON, parsed object, and malformed JSON safely', () => {
    expect(parseWorkspacePluginSettings(null)).toEqual({});
    expect(parseWorkspacePluginSettings('{not-json')).toEqual({});
    expect(
      parseWorkspacePluginSettings(
        JSON.stringify({ plugins: { enabled: { ai: true, other: 'yes' } } })
      )
    ).toEqual({ ai: true });
    expect(
      parseWorkspacePluginSettings({
        plugins: { enabled: { 'hello-plugin': false, '__proto__': true } },
      })
    ).toEqual({ 'hello-plugin': false });
  });
});

describe('extractDocumentPlainText', () => {
  it('preserves task checkboxes, ordering, and nested paragraphs', () => {
    const text = extractDocumentPlainText(
      {
        type: 'rich_text',
        blocks: {
          b1: {
            id: 'b1',
            type: 'heading',
            parentId: 'doc1',
            index: 'a0',
            content: [{ type: 'text', text: 'Roadmap' }],
          },
          b2: {
            id: 'b2',
            type: 'taskList',
            parentId: 'doc1',
            index: 'a1',
            content: [],
          },
          b3: {
            id: 'b3',
            type: 'taskItem',
            parentId: 'b2',
            index: 'a0',
            attrs: { checked: false },
            content: [],
          },
          b3p: {
            id: 'b3p',
            type: 'paragraph',
            parentId: 'b3',
            index: 'a0',
            content: [{ type: 'text', text: 'Write spec' }],
          },
          b4: {
            id: 'b4',
            type: 'taskItem',
            parentId: 'b2',
            index: 'a1',
            attrs: { checked: true },
            content: [{ type: 'text', text: 'Merge PR' }],
          },
        },
      },
      'doc1'
    );

    expect(text).toBe('Roadmap\n[ ] Write spec\n[x] Merge PR');
  });
});
