import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PluginPanel } from '@colanode/ui/components/plugins/plugin-panel';
import { WorkspacePluginsSettings } from '@colanode/ui/components/plugins/workspace-plugins-settings';
import type { PluginsContextValue } from '@colanode/ui/contexts/plugins';

import { customRender, fireEvent, screen } from '../test-utils';

const navigateMock = vi.fn();
let mockPluginsState: PluginsContextValue;

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@tanstack/react-router'
  );
  return {
    ...actual,
    useNavigate: () => navigateMock,
    useLocation: () => ({ pathname: '/workspace/user1/0123456789abcdefghijklmno' }),
  };
});

vi.mock('@colanode/ui/contexts/plugins', () => ({
  usePlugins: () => mockPluginsState,
  extractActiveNodeIdFromPath: (pathname: string) =>
    pathname.split('/')[3] || undefined,
}));

vi.mock('@colanode/ui/contexts/workspace', () => ({
  useWorkspace: () => ({
    workspaceId: 'ws1',
    accountId: 'acc1',
    userId: 'user1',
    role: 'owner',
    collections: {},
  }),
}));

vi.mock('@colanode/ui/hooks/use-is-mobile', () => ({
  useIsMobile: () => false,
}));

const samplePlugin = {
  id: 'hello-plugin',
  name: 'Hello Plugin',
  version: '1.0.0',
  description: 'Sample description',
  icon: 'sparkles',
  minCoreVersion: '0.6.0',
  requestedScopes: ['pages:read' as const],
  grantedScopes: ['pages:read' as const],
  enabledInWorkspace: true,
  healthy: true,
  compatible: true,
  statusReason: null,
  ui: {
    slot: 'sidebar' as const,
    panelPath: '/panel',
    sandbox: 'allow-scripts allow-forms allow-downloads',
  },
};

const baseState = (): PluginsContextValue => ({
  hostEnabled: true,
  canManage: true,
  coreVersion: '0.6.0',
  catalogConfigured: false,
  isLoading: false,
  plugins: [samplePlugin],
  catalog: null,
  isCatalogLoading: false,
  activePluginId: null,
  activePlugin: null,
  activeNodeId: '0123456789abcdefghijklmno',
  session: null,
  isSessionLoading: false,
  sessionError: null,
  refreshPlugins: vi.fn().mockResolvedValue(undefined),
  loadCatalog: vi.fn().mockResolvedValue(undefined),
  openPlugin: vi.fn().mockResolvedValue(undefined),
  closePlugin: vi.fn(),
  reloadActivePlugin: vi.fn().mockResolvedValue(undefined),
  togglePlugin: vi.fn().mockResolvedValue({ ok: true }),
});

describe('components/PluginPanel', () => {
  beforeEach(() => {
    navigateMock.mockReset();
    mockPluginsState = baseState();
  });

  it('renders a strictly sandboxed iframe without allow-same-origin', () => {
    mockPluginsState.activePluginId = samplePlugin.id;
    mockPluginsState.activePlugin = samplePlugin;
    mockPluginsState.session = {
      sessionId: 'cni_test_session_1234567890',
      pluginId: samplePlugin.id,
      ingressBaseUrl: 'http://localhost:3000/client/v1/plugins/ingress/cni_test',
      panelUrl: 'http://localhost:3000/client/v1/plugins/ingress/cni_test/panel',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      sandbox: 'allow-scripts allow-forms allow-downloads',
    };

    customRender(<PluginPanel />);

    const iframe = screen.getByTitle('Hello Plugin') as HTMLIFrameElement;
    expect(iframe).toHaveAttribute(
      'sandbox',
      'allow-scripts allow-forms allow-downloads'
    );
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');
  });

  it('validates postMessage source and nodeId format before navigating', () => {
    mockPluginsState.activePluginId = samplePlugin.id;
    mockPluginsState.activePlugin = samplePlugin;
    mockPluginsState.session = {
      sessionId: 'cni_test_session_1234567890',
      pluginId: samplePlugin.id,
      ingressBaseUrl: 'http://localhost:3000/client/v1/plugins/ingress/cni_test',
      panelUrl: 'http://localhost:3000/client/v1/plugins/ingress/cni_test/panel',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      sandbox: 'allow-scripts allow-forms allow-downloads',
    };

    customRender(<PluginPanel />);
    const iframe = screen.getByTitle('Hello Plugin') as HTMLIFrameElement;
    const validNodeId = '0195f1a2b3c4d5e6f7a8b9c0';

    // Untrusted source ignored
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        data: { type: 'colanode:navigate', nodeId: validNodeId },
      })
    );
    expect(navigateMock).not.toHaveBeenCalled();

    // Invalid nodeId ignored even from iframe source
    window.dispatchEvent(
      new MessageEvent('message', {
        source: iframe.contentWindow,
        data: { type: 'colanode:navigate', nodeId: '../settings' },
      })
    );
    expect(navigateMock).not.toHaveBeenCalled();

    // Valid nodeId from iframe navigates
    window.dispatchEvent(
      new MessageEvent('message', {
        source: iframe.contentWindow,
        data: { type: 'colanode:navigate', nodeId: validNodeId },
      })
    );
    expect(navigateMock).toHaveBeenCalledWith({
      to: '/workspace/$userId/$nodeId',
      params: { userId: 'user1', nodeId: validNodeId },
    });
  });
});

describe('components/WorkspacePluginsSettings', () => {
  beforeEach(() => {
    mockPluginsState = baseState();
  });

  it('renders nothing when hostEnabled is false', () => {
    mockPluginsState.hostEnabled = false;
    const { container } = customRender(<WorkspacePluginsSettings />);
    expect(container.firstChild).toBeNull();
  });

  it('allows managers to toggle plugins and disables switch for non-managers', () => {
    const { rerender } = customRender(<WorkspacePluginsSettings />);
    const toggle = screen.getByRole('switch');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(toggle).not.toBeDisabled();

    fireEvent.click(toggle);
    expect(mockPluginsState.togglePlugin).toHaveBeenCalledWith(
      'hello-plugin',
      false
    );

    mockPluginsState = { ...baseState(), canManage: false };
    rerender(<WorkspacePluginsSettings />);
    expect(screen.getByRole('switch')).toBeDisabled();
    expect(
      screen.getByText(/only workspace owners or admins/i)
    ).toBeInTheDocument();
  });

  it('blocks enabling incompatible plugins and renders Catalog tab when configured', () => {
    mockPluginsState = {
      ...baseState(),
      catalogConfigured: true,
      plugins: [
        {
          ...samplePlugin,
          enabledInWorkspace: false,
          healthy: false,
          compatible: false,
          statusReason: 'Requires Colanode >= 0.9.0 (current: 0.6.0)',
        },
      ],
      catalog: {
        configured: true,
        coreVersion: '0.6.0',
        schemaVersion: 1,
        fetchedAt: '2026-12-29T00:00:00.000Z',
        error: null,
        items: [
          {
            id: 'ai-assistant',
            name: 'AI Assistant',
            version: '1.0.0',
            description: 'AI plugin',
            category: 'ai',
            icon: 'sparkles',
            minCoreVersion: '0.6.0',
            image: 'ghcr.io/lexaul/colanode-plugin-ai:latest',
            requiredScopes: ['pages:read'],
            installed: true,
            enabledInWorkspace: false,
            installedVersion: '1.0.0',
            updateAvailable: false,
            compatible: true,
            configSnippet: '{"schemaVersion":1}',
            composeCommand: 'docker compose up -d',
          },
        ],
      },
    };

    customRender(<WorkspacePluginsSettings />);
    expect(screen.getByText('Incompatible')).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeDisabled();
    expect(screen.getByRole('tab', { name: /catalog/i })).toBeInTheDocument();
  });
});
