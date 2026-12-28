import { VisuallyHidden } from '@radix-ui/react-visually-hidden';
import { useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect } from 'react';

import { AiPanelContent } from '@colanode/ui/components/ai/ai-panel-content';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@colanode/ui/components/ui/sheet';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { useLocalAi } from '@colanode/ui/contexts/local-ai';
import { useWorkspace } from '@colanode/ui/contexts/workspace';
import { useIsMobile } from '@colanode/ui/hooks/use-is-mobile';

export const AiDrawer = () => {
  const ai = useLocalAi();
  const workspace = useWorkspace();
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const navigate = useNavigate();

  // Desktop Escape closes panel without cancelling background jobs.
  useEffect(() => {
    if (!ai.isOpen || isMobile) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        ai.closePanel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [ai.isOpen, ai.closePanel, isMobile]);

  const handleNavigateSource = useCallback(
    (nodeId: string) => {
      void navigate({
        to: '/workspace/$userId/$nodeId',
        params: {
          userId: workspace.userId,
          nodeId,
        },
      });
      if (isMobile) {
        ai.closePanel();
      }
    },
    [navigate, workspace.userId, isMobile, ai]
  );

  if (isMobile) {
    return (
      <Sheet open={ai.isOpen} onOpenChange={ai.setOpen}>
        <SheetContent
          side="right"
          className="w-full max-w-[100vw] p-0 gap-0 sm:max-w-md [&>button]:hidden"
        >
          <VisuallyHidden>
            <SheetTitle>{t('ai.title')}</SheetTitle>
            <SheetDescription>{t('ai.result.empty')}</SheetDescription>
          </VisuallyHidden>
          <AiPanelContent
            onNavigateSource={handleNavigateSource}
            onClose={ai.closePanel}
          />
        </SheetContent>
      </Sheet>
    );
  }

  if (!ai.isOpen) {
    return null;
  }

  return (
    <aside className="w-[380px] xl:w-[420px] h-full border-l border-border bg-background flex flex-col shrink-0 print:hidden">
      <AiPanelContent
        onNavigateSource={handleNavigateSource}
        onClose={ai.closePanel}
      />
    </aside>
  );
};
