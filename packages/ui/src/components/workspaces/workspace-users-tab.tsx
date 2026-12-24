import { TabItem } from '@colanode/ui/components/layouts/tabs/tab-item';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { defaultIcons } from '@colanode/ui/lib/assets';

export const WorkspaceUsersTab = () => {
  const { t } = useI18n();
  return (
    <TabItem
      id="users"
      avatar={defaultIcons.users}
      name={t('navigation.users')}
    />
  );
};
