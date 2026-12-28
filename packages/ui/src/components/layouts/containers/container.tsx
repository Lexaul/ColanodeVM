import { Fullscreen, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { AiTriggerButton } from '@colanode/ui/components/ai/ai-trigger-button';
import { SidebarMobile } from '@colanode/ui/components/layouts/sidebars/sidebar-mobile';
import {
  ScrollArea,
  ScrollBar,
  ScrollViewport,
} from '@colanode/ui/components/ui/scroll-area';
import { WorkspaceSyncStatus } from '@colanode/ui/components/workspaces/workspace-sync-status';
import { useApp } from '@colanode/ui/contexts/app';
import {
  ContainerContext,
  ContainerType,
} from '@colanode/ui/contexts/container';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useIsMobile } from '@colanode/ui/hooks/use-is-mobile';
import { cn } from '@colanode/ui/lib/utils';

const isIosDevice = (): boolean => {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
};

interface ContainerProps {
  type: ContainerType;
  children: React.ReactNode;
  breadcrumb?: React.ReactNode;
  actions?: React.ReactNode;
  onFullscreen?: () => void;
  onClose?: () => void;
}

export const Container = ({
  type,
  children,
  breadcrumb,
  actions,
  onFullscreen,
  onClose,
}: ContainerProps) => {
  const app = useApp();
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const [headerOffsetY, setHeaderOffsetY] = useState(0);

  const scrollAreaRef = useRef<HTMLDivElement>(null!);
  const scrollViewportRef = useRef<HTMLDivElement>(null!);

  useEffect(() => {
    if (type !== 'full' || !isIosDevice() || !window.visualViewport) {
      return;
    }

    const viewport = window.visualViewport;
    const updateOffset = () => {
      const next = Math.max(0, Math.round(viewport.offsetTop));
      setHeaderOffsetY((prev) => (prev === next ? prev : next));
    };

    updateOffset();
    viewport.addEventListener('resize', updateOffset);
    viewport.addEventListener('scroll', updateOffset);

    return () => {
      viewport.removeEventListener('resize', updateOffset);
      viewport.removeEventListener('scroll', updateOffset);
    };
  }, [type]);

  return (
    <ContainerContext.Provider
      value={{
        type,
        scrollAreaRef,
        scrollViewportRef,
      }}
    >
      <div className="flex h-full flex-col print:block print:h-auto">
        <div
          style={
            headerOffsetY > 0
              ? {
                  transform: `translateY(${headerOffsetY}px)`,
                  willChange: 'transform',
                }
              : undefined
          }
          className={cn(
            'sticky top-0 z-20 flex flex-row w-full items-center gap-2 p-3 h-10 mb-2 shrink-0 bg-background/80 backdrop-blur print:hidden',
            app.type === 'mobile' && 'p-0 pr-2'
          )}
        >
          {isMobile && type === 'full' && <SidebarMobile />}
          {type === 'modal' && onFullscreen && (
            <Fullscreen
              className="size-4 cursor-pointer text-muted-foreground hover:text-foreground"
              onClick={onFullscreen}
            />
          )}
          <div className="flex-1 flex justify-between items-center gap-2 min-w-0">
            <div className="min-w-0">{type === 'full' ? breadcrumb : null}</div>
            <div className="flex items-center gap-2 shrink-0">
              {type === 'full' && <WorkspaceSyncStatus />}
              {isMobile && type === 'full' && (
                <AiTriggerButton variant="mobile-header" />
              )}
              {actions}
              {type === 'modal' && onClose && (
                <button
                  type="button"
                  aria-label={t('common.close')}
                  title={t('common.close')}
                  onClick={onClose}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
          </div>
        </div>
        <ScrollArea
          ref={scrollAreaRef}
          className="overflow-hidden h-full print:h-auto print:overflow-visible"
        >
          <ScrollViewport
            ref={scrollViewportRef}
            className="h-full print:h-auto print:overflow-visible"
          >
            <div className="lg:px-10 px-4 min-h-0 flex-1 h-full print:h-auto print:px-0">
              {children}
            </div>
          </ScrollViewport>
          <ScrollBar orientation="horizontal" className="print:hidden" />
          <ScrollBar orientation="vertical" className="print:hidden" />
        </ScrollArea>
      </div>
    </ContainerContext.Provider>
  );
};
