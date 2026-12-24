import { BreadcrumbItem } from '@colanode/ui/components/layouts/containers/breadcrumb-item';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { defaultIcons } from '@colanode/ui/lib/assets';

export const AccountSettingsBreadcrumb = () => {
  const { t } = useI18n();
  return (
    <BreadcrumbItem
      id="settings"
      avatar={defaultIcons.settings}
      name={t('accounts.settingsTab')}
    />
  );
};
