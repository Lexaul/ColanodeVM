import { Tab } from '@colanode/ui/components/layouts/tabs/tab';
import { useI18n } from '@colanode/ui/contexts/i18n';

export const WorkspaceCreateTab = () => {
  const { t } = useI18n();

  return (
    <Tab
      id="workspace-create"
      avatar="01jhzfk4kwzxnypdthd7x6gbmgic"
      name={t('workspaces.createWorkspaceTab')}
    />
  );
};
