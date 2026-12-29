import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  compareSemver,
  DEFAULT_PLUGIN_SANDBOX,
  isCoreVersionCompatible,
  isNewerVersion,
  pluginManifestSchema,
  validatePluginSandbox,
} from '@colanode/core';
import {
  buildPluginTargetUrl,
  clearPluginConfigDirCache,
  extractDocumentPlainText,
  loadPluginEntriesFromConfig,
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

describe('plugin semver compatibility & update comparison', () => {
  it('compares semver strings including prereleases and v-prefixes', () => {
    expect(compareSemver('0.6.0', '0.6.0')).toBe(0);
    expect(compareSemver('v0.6.1', '0.6.0')).toBe(1);
    expect(compareSemver('0.5.3', '0.6.0')).toBe(-1);
    expect(compareSemver('0.6.0', '0.6.0-beta.1')).toBe(1);
    expect(compareSemver('0.6.0-beta.2', '0.6.0-beta.1')).toBe(1);
    expect(compareSemver('not-a-version', '0.6.0')).toBeNull();
  });

  it('treats local/dev builds as compatible and enforces semver on tagged builds', () => {
    expect(isCoreVersionCompatible('local', '0.6.0')).toBe(true);
    expect(isCoreVersionCompatible('0.6.0', '0.6.0')).toBe(true);
    expect(isCoreVersionCompatible('0.6.2', '0.6.0')).toBe(true);
    expect(isCoreVersionCompatible('0.5.3', '0.6.0')).toBe(false);
    expect(isNewerVersion('1.1.0', '1.0.0')).toBe(true);
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false);
  });
});

describe('drop-in conf.d loader', () => {
  it('merges inline entries with conf.d/*.json, skips example/invalid/duplicate files', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'colanode-confd-'));
    try {
      fs.writeFileSync(
        path.join(tmpDir, 'valid-mod.json'),
        JSON.stringify({
          schemaVersion: 1,
          id: 'valid-mod',
          baseUrl: 'http://valid-mod:8090',
          allowedScopes: ['pages:read'],
        })
      );
      fs.writeFileSync(
        path.join(tmpDir, 'ignored.example.json'),
        JSON.stringify({
          schemaVersion: 1,
          id: 'ignored-mod',
          baseUrl: 'http://ignored:8090',
        })
      );
      fs.writeFileSync(
        path.join(tmpDir, 'bad-schema.json'),
        JSON.stringify({
          schemaVersion: 2,
          id: 'bad-schema',
          baseUrl: 'http://bad:8090',
        })
      );
      fs.writeFileSync(
        path.join(tmpDir, 'duplicate.json'),
        JSON.stringify({
          schemaVersion: 1,
          id: 'inline-mod',
          baseUrl: 'http://dup:8090',
        })
      );
      fs.writeFileSync(path.join(tmpDir, 'broken.json'), '{not-json');

      clearPluginConfigDirCache();
      const loaded = loadPluginEntriesFromConfig(
        {
          enabled: true,
          configDir: tmpDir,
          catalogCacheTtlSeconds: 300,
          tokenTtlSeconds: 300,
          sessionTtlSeconds: 900,
          manifestCacheTtlSeconds: 60,
          entries: [
            {
              schemaVersion: 1,
              id: 'inline-mod',
              baseUrl: 'http://inline-mod:8090',
              enabled: true,
              defaultEnabled: false,
              allowedScopes: ['pages:read'],
              timeoutMs: 30000,
            },
          ],
        },
        { forceRefresh: true }
      );

      expect(loaded.entries.map((e) => e.id)).toEqual(['inline-mod', 'valid-mod']);
      expect(loaded.loadErrors).toHaveLength(3);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
