import { BreadcrumbItem } from '@colanode/ui/components/layouts/containers/breadcrumb-item';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { defaultIcons } from '@colanode/ui/lib/assets';

export const WorkspaceDownloadsBreadcrumb = () => {
  const { t } = useI18n();
  return (
    <BreadcrumbItem
      id="downloads"
      avatar={defaultIcons.downloads}
      name={t('navigation.downloads')}
    />
  );
};
