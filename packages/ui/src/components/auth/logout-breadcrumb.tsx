import { BreadcrumbItem } from '@colanode/ui/components/layouts/containers/breadcrumb-item';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { defaultIcons } from '@colanode/ui/lib/assets';

export const LogoutBreadcrumb = () => {
  const { t } = useI18n();
  return (
    <BreadcrumbItem
      id="logout"
      avatar={defaultIcons.logout}
      name={t('accounts.logoutTitle')}
    />
  );
};
