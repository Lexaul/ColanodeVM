import { useLocation } from '@tanstack/react-router';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import type {
  WorkspacePluginCatalogOutput,
  WorkspacePluginOutput,
  WorkspacePluginSessionOutput,
} from '@colanode/core';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useWorkspace } from '@colanode/ui/contexts/workspace';

const RESERVED_WORKSPACE_SEGMENTS = new Set([
  'settings',
  'users',
  'uploads',
  'downloads',
  'account',
  'appearance',
  'info',
  'logout',
  'home',
]);

const NODE_ID_PATTERN = /^[a-z0-9]{20,36}$/i;

export const extractActiveNodeIdFromPath = (
  pathname: string
): string | undefined => {
  const match = pathname.match(/^\/workspace\/[^/]+\/([^/?#]+)/);
  const segment = match?.[1];
  if (!segment || RESERVED_WORKSPACE_SEGMENTS.has(segment)) {
    return undefined;
  }

  return NODE_ID_PATTERN.test(segment) ? segment : undefined;
};

export interface PluginsContextValue {
  hostEnabled: boolean;
  canManage: boolean;
  coreVersion: string;
  catalogConfigured: boolean;
  isLoading: boolean;
  plugins: WorkspacePluginOutput[];
  catalog: WorkspacePluginCatalogOutput | null;
  isCatalogLoading: boolean;
  activePluginId: string | null;
  activePlugin: WorkspacePluginOutput | null;
  activeNodeId?: string;
  session: WorkspacePluginSessionOutput | null;
  isSessionLoading: boolean;
  sessionError: string | null;
  refreshPlugins: (force?: boolean) => Promise<void>;
  loadCatalog: (force?: boolean) => Promise<void>;
  openPlugin: (pluginId: string) => Promise<void>;
  closePlugin: () => void;
  reloadActivePlugin: () => Promise<void>;
  togglePlugin: (
    pluginId: string,
    enabled: boolean
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
}

const PluginsContext = createContext<PluginsContextValue>({
  hostEnabled: false,
  canManage: false,
  coreVersion: 'local',
  catalogConfigured: false,
  isLoading: false,
  plugins: [],
  catalog: null,
  isCatalogLoading: false,
  activePluginId: null,
  activePlugin: null,
  session: null,
  isSessionLoading: false,
  sessionError: null,
  refreshPlugins: async () => {},
  loadCatalog: async () => {},
  openPlugin: async () => {},
  closePlugin: () => {},
  reloadActivePlugin: async () => {},
  togglePlugin: async () => ({ ok: false, error: 'Plugin context unavailable' }),
});

export const PluginsProvider = ({ children }: { children: ReactNode }) => {
  const workspace = useWorkspace();
  const { locale } = useI18n();
  const location = useLocation();

  const [hostEnabled, setHostEnabled] = useState(false);
  const [canManage, setCanManage] = useState(false);
  const [coreVersion, setCoreVersion] = useState('local');
  const [catalogConfigured, setCatalogConfigured] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [plugins, setPlugins] = useState<WorkspacePluginOutput[]>([]);
  const [catalog, setCatalog] = useState<WorkspacePluginCatalogOutput | null>(
    null
  );
  const [isCatalogLoading, setIsCatalogLoading] = useState(false);
  const [activePluginId, setActivePluginId] = useState<string | null>(null);
  const [session, setSession] = useState<WorkspacePluginSessionOutput | null>(
    null
  );
  const [isSessionLoading, setIsSessionLoading] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const requestCounterRef = useRef(0);
  const activeNodeId = useMemo(
    () => extractActiveNodeIdFromPath(location.pathname),
    [location.pathname]
  );

  const refreshPlugins = useCallback(
    async (force = false) => {
      setIsLoading(true);
      try {
        const result = await window.colanode.executeMutation({
          type: 'plugins.list',
          userId: workspace.userId,
          refresh: force,
        });

        if (!result.success) {
          setHostEnabled(false);
          setCanManage(false);
          setCatalogConfigured(false);
          setPlugins([]);
          return;
        }

        setHostEnabled(result.output.hostEnabled);
        setCanManage(result.output.canManage);
        setCoreVersion(result.output.coreVersion);
        setCatalogConfigured(result.output.catalogConfigured);
        setPlugins(result.output.plugins);
      } catch {
        setHostEnabled(false);
        setCanManage(false);
        setCatalogConfigured(false);
        setPlugins([]);
      } finally {
        setIsLoading(false);
      }
    },
    [workspace.userId]
  );

  const loadCatalog = useCallback(
    async (force = false) => {
      setIsCatalogLoading(true);
      try {
        const result = await window.colanode.executeMutation({
          type: 'plugins.catalog',
          userId: workspace.userId,
          refresh: force,
        });

        if (result.success) {
          setCatalog(result.output);
        }
      } catch {
        // Ignore transient catalog fetch errors
      } finally {
        setIsCatalogLoading(false);
      }
    },
    [workspace.userId]
  );

  useEffect(() => {
    setActivePluginId(null);
    setSession(null);
    setSessionError(null);
    setCatalog(null);
    void refreshPlugins(false);
  }, [workspace.workspaceId, refreshPlugins]);

  const closePlugin = useCallback(() => {
    requestCounterRef.current += 1;
    setActivePluginId(null);
    setSession(null);
    setSessionError(null);
    setIsSessionLoading(false);
  }, []);

  const openPlugin = useCallback(
    async (pluginId: string) => {
      const requestId = requestCounterRef.current + 1;
      requestCounterRef.current = requestId;

      setActivePluginId(pluginId);
      setSession(null);
      setSessionError(null);
      setIsSessionLoading(true);

      try {
        const result = await window.colanode.executeMutation({
          type: 'plugins.session.create',
          userId: workspace.userId,
          pluginId,
          locale,
          activeNodeId,
        });

        if (requestCounterRef.current !== requestId) {
          return;
        }

        if (!result.success) {
          setSessionError(result.error.message);
          return;
        }

        setSession(result.output);
      } catch (error) {
        if (requestCounterRef.current !== requestId) {
          return;
        }
        setSessionError(
          error instanceof Error ? error.message : 'Failed to start plugin'
        );
      } finally {
        if (requestCounterRef.current === requestId) {
          setIsSessionLoading(false);
        }
      }
    },
    [workspace.userId, locale, activeNodeId]
  );

  const reloadActivePlugin = useCallback(async () => {
    if (!activePluginId) {
      return;
    }

    await openPlugin(activePluginId);
  }, [activePluginId, openPlugin]);

  const togglePlugin = useCallback(
    async (
      pluginId: string,
      enabled: boolean
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        const result = await window.colanode.executeMutation({
          type: 'plugins.toggle',
          userId: workspace.userId,
          pluginId,
          enabled,
        });

        if (!result.success) {
          return { ok: false, error: result.error.message };
        }

        setPlugins((prev) =>
          prev.map((plugin) =>
            plugin.id === pluginId ? result.output : plugin
          )
        );

        if (!enabled && activePluginId === pluginId) {
          closePlugin();
        }

        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error ? error.message : 'Failed to update plugin',
        };
      }
    },
    [workspace.userId, activePluginId, closePlugin]
  );

  const activePlugin = useMemo(() => {
    if (!activePluginId) {
      return null;
    }
    return plugins.find((plugin) => plugin.id === activePluginId) ?? null;
  }, [activePluginId, plugins]);

  const value = useMemo<PluginsContextValue>(
    () => ({
      hostEnabled,
      canManage,
      coreVersion,
      catalogConfigured,
      isLoading,
      plugins,
      catalog,
      isCatalogLoading,
      activePluginId,
      activePlugin,
      activeNodeId,
      session,
      isSessionLoading,
      sessionError,
      refreshPlugins,
      loadCatalog,
      openPlugin,
      closePlugin,
      reloadActivePlugin,
      togglePlugin,
    }),
    [
      hostEnabled,
      canManage,
      coreVersion,
      catalogConfigured,
      isLoading,
      plugins,
      catalog,
      isCatalogLoading,
      activePluginId,
      activePlugin,
      activeNodeId,
      session,
      isSessionLoading,
      sessionError,
      refreshPlugins,
      loadCatalog,
      openPlugin,
      closePlugin,
      reloadActivePlugin,
      togglePlugin,
    ]
  );

  return (
    <PluginsContext.Provider value={value}>{children}</PluginsContext.Provider>
  );
};

export const usePlugins = (): PluginsContextValue => {
  return useContext(PluginsContext);
};
