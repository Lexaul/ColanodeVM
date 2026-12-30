import { Copy, ExternalLink, RefreshCw, Terminal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { PluginIcon } from '@colanode/ui/components/plugins/plugin-icon';
import { Badge } from '@colanode/ui/components/ui/badge';
import { Button } from '@colanode/ui/components/ui/button';
import { Separator } from '@colanode/ui/components/ui/separator';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@colanode/ui/components/ui/tabs';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { usePlugins } from '@colanode/ui/contexts/plugins';
import { cn } from '@colanode/ui/lib/utils';

const copyToClipboard = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
};

export const WorkspacePluginsSettings = () => {
  const { t } = useI18n();
  const {
    hostEnabled,
    canManage,
    catalogConfigured,
    isLoading,
    plugins,
    catalog,
    isCatalogLoading,
    refreshPlugins,
    loadCatalog,
    togglePlugin,
  } = usePlugins();
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'installed' | 'catalog'>('installed');

  useEffect(() => {
    if (hostEnabled && catalogConfigured && catalog === null && !isCatalogLoading) {
      void loadCatalog(false);
    }
  }, [hostEnabled, catalogConfigured, catalog, isCatalogLoading, loadCatalog]);

  if (!hostEnabled) {
    return null;
  }

  const handleToggle = async (pluginId: string, nextEnabled: boolean) => {
    setUpdatingId(pluginId);
    try {
      const result = await togglePlugin(pluginId, nextEnabled);
      if (!result.ok) {
        toast.error(result.error || t('plugins.toggleFailed'));
        return;
      }

      toast.success(
        nextEnabled ? t('plugins.toggledEnabled') : t('plugins.toggledDisabled')
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const handleRefresh = () => {
    void refreshPlugins(true);
    if (catalogConfigured) {
      void loadCatalog(true);
    }
  };

  const handleCopy = async (text: string, label: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      toast.success(label);
    } else {
      toast.error(t('plugins.copyFailed'));
    }
  };

  const installedList = (
    <div className="space-y-4">
      {!canManage && (
        <p className="text-xs text-muted-foreground">
          {t('plugins.readOnlyHint')}
        </p>
      )}

      {plugins.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('plugins.empty')}</p>
      ) : (
        <div className="space-y-3">
          {plugins.map((plugin) => {
            const isUpdating = updatingId === plugin.id;
            const blockEnable = !plugin.enabledInWorkspace && !plugin.compatible;
            return (
              <div
                key={plugin.id}
                className="flex items-start justify-between gap-4 rounded-lg border border-border p-4"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40">
                    <PluginIcon
                      name={plugin.icon}
                      className="size-4 text-foreground"
                    />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{plugin.name}</span>
                      <Badge
                        variant="secondary"
                        className="text-[10px] px-1.5 py-0"
                      >
                        v{plugin.version}
                      </Badge>
                      {!plugin.compatible ? (
                        <Badge
                          variant="destructive"
                          className="text-[10px] px-1.5 py-0"
                        >
                          {t('plugins.incompatible')}
                        </Badge>
                      ) : (
                        <Badge
                          variant={plugin.healthy ? 'outline' : 'destructive'}
                          className="text-[10px] px-1.5 py-0"
                        >
                          {plugin.healthy
                            ? t('plugins.healthy')
                            : t('plugins.unavailable')}
                        </Badge>
                      )}
                    </div>
                    {plugin.description && (
                      <p className="text-xs text-muted-foreground">
                        {plugin.description}
                      </p>
                    )}
                    {(!plugin.healthy || !plugin.compatible) &&
                      plugin.statusReason && (
                        <p className="text-xs text-destructive">
                          {plugin.statusReason}
                        </p>
                      )}
                    {plugin.grantedScopes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[11px] text-muted-foreground">
                          {t('plugins.scopes')}:
                        </span>
                        {plugin.grantedScopes.map((scope) => (
                          <Badge
                            key={scope}
                            variant="outline"
                            className="text-[10px] font-mono px-1.5 py-0"
                          >
                            {scope}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <Button
                  type="button"
                  role="switch"
                  aria-checked={plugin.enabledInWorkspace}
                  variant={plugin.enabledInWorkspace ? 'default' : 'outline'}
                  size="sm"
                  disabled={!canManage || isUpdating || blockEnable}
                  onClick={() =>
                    void handleToggle(plugin.id, !plugin.enabledInWorkspace)
                  }
                  className="shrink-0"
                >
                  {plugin.enabledInWorkspace
                    ? t('plugins.disable')
                    : t('plugins.enable')}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const catalogView = (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {t('plugins.catalogHint')}
      </p>

      {isCatalogLoading && !catalog ? (
        <p className="text-sm text-muted-foreground">
          {t('plugins.catalogLoading')}
        </p>
      ) : catalog?.error ? (
        <p className="text-xs text-destructive">{catalog.error}</p>
      ) : !catalog || catalog.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('plugins.catalogEmpty')}
        </p>
      ) : (
        <div className="space-y-3">
          {catalog.items.map((item) => (
            <div
              key={item.id}
              className="space-y-3 rounded-lg border border-border p-4"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40">
                    <PluginIcon
                      name={item.icon}
                      className="size-4 text-foreground"
                    />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{item.name}</span>
                      <Badge
                        variant="secondary"
                        className="text-[10px] px-1.5 py-0"
                      >
                        v{item.version}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="text-[10px] px-1.5 py-0"
                      >
                        {item.category}
                      </Badge>
                      {item.installed && (
                        <Badge
                          variant="default"
                          className="text-[10px] px-1.5 py-0"
                        >
                          {t('plugins.installedBadge')}
                        </Badge>
                      )}
                      {item.updateAvailable && item.installedVersion && (
                        <Badge
                          variant="secondary"
                          className="text-[10px] px-1.5 py-0"
                        >
                          {t('plugins.updateAvailable', {
                            from: item.installedVersion,
                            to: item.version,
                          })}
                        </Badge>
                      )}
                      {!item.compatible && (
                        <Badge
                          variant="destructive"
                          className="text-[10px] px-1.5 py-0"
                        >
                          {t('plugins.requiresCore', {
                            version: item.minCoreVersion,
                          })}
                        </Badge>
                      )}
                    </div>
                    {item.description && (
                      <p className="text-xs text-muted-foreground">
                        {item.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[11px] text-muted-foreground font-mono">
                        {item.image}
                      </span>
                    </div>
                    {item.requiredScopes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-muted-foreground">
                          {t('plugins.scopes')}:
                        </span>
                        {item.requiredScopes.map((scope) => (
                          <Badge
                            key={scope}
                            variant="outline"
                            className="text-[10px] font-mono px-1.5 py-0"
                          >
                            {scope}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                {item.homepageUrl && (
                  <a
                    href={item.homepageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <ExternalLink className="size-3.5" />
                  </a>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 text-xs"
                  onClick={() =>
                    void handleCopy(
                      item.configSnippet,
                      t('plugins.copiedConfig')
                    )
                  }
                >
                  <Copy className="size-3" />
                  {t('plugins.copyConfig')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1.5 text-xs"
                  onClick={() =>
                    void handleCopy(
                      item.composeCommand,
                      t('plugins.copiedCompose')
                    )
                  }
                >
                  <Terminal className="size-3" />
                  {t('plugins.copyCompose')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold tracking-tight">
            {t('plugins.title')}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t('plugins.description')}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleRefresh}
          disabled={isLoading || isCatalogLoading}
          className="gap-1.5 shrink-0"
        >
          <RefreshCw
            className={cn(
              'size-3.5',
              (isLoading || isCatalogLoading) && 'animate-spin'
            )}
          />
          {t('plugins.refresh')}
        </Button>
      </div>
      <Separator />

      {catalogConfigured ? (
        <Tabs
          value={activeTab}
          onValueChange={(value) =>
            setActiveTab(value === 'catalog' ? 'catalog' : 'installed')
          }
          className="space-y-4"
        >
          <TabsList>
            <TabsTrigger value="installed">
              {t('plugins.tabInstalled')} ({plugins.length})
            </TabsTrigger>
            <TabsTrigger value="catalog">
              {t('plugins.tabCatalog')}
              {catalog ? ` (${catalog.items.length})` : ''}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="installed">{installedList}</TabsContent>
          <TabsContent value="catalog">{catalogView}</TabsContent>
        </Tabs>
      ) : (
        installedList
      )}
    </div>
  );
};
