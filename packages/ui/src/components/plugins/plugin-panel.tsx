import { useNavigate } from '@tanstack/react-router';
import { RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { PluginIcon } from '@colanode/ui/components/plugins/plugin-icon';
import { Badge } from '@colanode/ui/components/ui/badge';
import { Button } from '@colanode/ui/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@colanode/ui/components/ui/sheet';
import { Spinner } from '@colanode/ui/components/ui/spinner';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { usePlugins } from '@colanode/ui/contexts/plugins';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import { useIsMobile } from '@colanode/ui/hooks/use-is-mobile';

const NODE_ID_PATTERN = /^[a-z0-9]{20,36}$/i;

const readHostTheme = (): 'light' | 'dark' => {
  if (typeof document === 'undefined') {
    return 'light';
  }
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
};

export const PluginPanel = () => {
  const workspace = useWorkspace();
  const { locale, t } = useI18n();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const {
    activePlugin,
    activeNodeId,
    session,
    isSessionLoading,
    sessionError,
    closePlugin,
    reloadActivePlugin,
  } = usePlugins();

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => readHostTheme());

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return;
    }

    const syncTheme = () => {
      const next = readHostTheme();
      setTheme((prev) => (prev === next ? prev : next));
    };

    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, []);

  const sendContext = useCallback(() => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) {
      return;
    }

    targetWindow.postMessage(
      {
        type: 'colanode:context',
        workspaceId: workspace.workspaceId,
        locale,
        activeNodeId: activeNodeId ?? null,
        theme,
      },
      '*'
    );
  }, [workspace.workspaceId, locale, activeNodeId, theme]);

  useEffect(() => {
    if (session) {
      sendContext();
    }
  }, [session, sendContext]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) {
        return;
      }

      const data: unknown = event.data;
      if (!data || typeof data !== 'object') {
        return;
      }

      const message = data as { type?: unknown; nodeId?: unknown };
      if (message.type === 'colanode:ready') {
        sendContext();
        return;
      }

      if (
        message.type === 'colanode:navigate' &&
        typeof message.nodeId === 'string' &&
        NODE_ID_PATTERN.test(message.nodeId)
      ) {
        void navigate({
          to: '/workspace/$userId/$nodeId',
          params: {
            userId: workspace.userId,
            nodeId: message.nodeId,
          },
        });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [navigate, sendContext, workspace.userId]);

  if (!activePlugin) {
    return null;
  }

  const panelBody = (
    <div className="flex h-full w-full flex-col bg-background">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          <PluginIcon
            name={activePlugin.icon}
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="truncate text-sm font-medium">
            {activePlugin.name}
          </span>
          <Badge variant="secondary" className="shrink-0 text-[10px] px-1.5 py-0">
            v{activePlugin.version}
          </Badge>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => void reloadActivePlugin()}
            title={t('plugins.reload')}
            aria-label={t('plugins.reload')}
          >
            <RefreshCw className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={closePlugin}
            title={t('plugins.close')}
            aria-label={t('plugins.close')}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {isSessionLoading && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-5" />
            <span>{t('plugins.loadingSession')}</span>
          </div>
        )}

        {!isSessionLoading && sessionError && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-sm font-medium text-foreground">
              {t('plugins.sessionError')}
            </p>
            <p className="max-w-xs text-xs text-muted-foreground">
              {sessionError}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void reloadActivePlugin()}
            >
              {t('plugins.retry')}
            </Button>
          </div>
        )}

        {!isSessionLoading && !sessionError && session && (
          <iframe
            ref={iframeRef}
            key={session.sessionId}
            src={session.panelUrl}
            title={activePlugin.name}
            sandbox={session.sandbox}
            referrerPolicy="no-referrer"
            onLoad={sendContext}
            className="h-full w-full flex-1 border-0 bg-background"
          />
        )}
      </div>
    </div>
  );

  if (isMobile) {
    return (
      <Sheet
        open={true}
        onOpenChange={(open) => {
          if (!open) {
            closePlugin();
          }
        }}
      >
        <SheetContent
          side="right"
          className="w-full p-0 sm:max-w-md"
          showCloseButton={false}
        >
          <SheetTitle className="sr-only">{activePlugin.name}</SheetTitle>
          <SheetDescription className="sr-only">
            {activePlugin.description || activePlugin.name}
          </SheetDescription>
          {panelBody}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <aside className="flex h-full w-[420px] shrink-0 flex-col border-l border-border bg-background xl:w-[480px] print:hidden">
      {panelBody}
    </aside>
  );
};
