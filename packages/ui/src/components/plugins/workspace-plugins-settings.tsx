import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { PluginIcon } from '@colanode/ui/components/plugins/plugin-icon';
import { Badge } from '@colanode/ui/components/ui/badge';
import { Button } from '@colanode/ui/components/ui/button';
import { Separator } from '@colanode/ui/components/ui/separator';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { usePlugins } from '@colanode/ui/contexts/plugins';
import { cn } from '@colanode/ui/lib/utils';

export const WorkspacePluginsSettings = () => {
  const { t } = useI18n();
  const { hostEnabled, canManage, isLoading, plugins, refreshPlugins, togglePlugin } =
    usePlugins();
  const [updatingId, setUpdatingId] = useState<string | null>(null);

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
          onClick={() => void refreshPlugins()}
          disabled={isLoading}
          className="gap-1.5 shrink-0"
        >
          <RefreshCw className={cn('size-3.5', isLoading && 'animate-spin')} />
          {t('plugins.refresh')}
        </Button>
      </div>
      <Separator />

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
                      <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                        v{plugin.version}
                      </Badge>
                      <Badge
                        variant={plugin.healthy ? 'outline' : 'destructive'}
                        className="text-[10px] px-1.5 py-0"
                      >
                        {plugin.healthy
                          ? t('plugins.healthy')
                          : t('plugins.unavailable')}
                      </Badge>
                    </div>
                    {plugin.description && (
                      <p className="text-xs text-muted-foreground">
                        {plugin.description}
                      </p>
                    )}
                    {!plugin.healthy && plugin.statusReason && (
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
                  disabled={!canManage || isUpdating}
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
};
