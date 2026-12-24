import { Container } from '@colanode/ui/components/layouts/containers/container';
import { WorkspaceHomeBreadcrumb } from '@colanode/ui/components/workspaces/workspace-home-breadcrumb';
import { useI18n } from '@colanode/ui/contexts/i18n';

export const WorkspaceHomeContainer = () => {
  const { t } = useI18n();

  return (
    <Container type="full" breadcrumb={<WorkspaceHomeBreadcrumb />}>
      <div className="h-full w-full flex flex-col gap-1">
        <div className="h-10 app-drag-region"></div>
        <div className="grow flex items-center justify-center">
          <p className="text-sm text-muted-foreground">
            {t('workspaces.homePrompt')}
          </p>
        </div>
      </div>
    </Container>
  );
};
