import { BreadcrumbItem } from '@colanode/ui/components/layouts/containers/breadcrumb-item';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { defaultIcons } from '@colanode/ui/lib/assets';

export const WorkspaceUploadsBreadcrumb = () => {
  const { t } = useI18n();
  return (
    <BreadcrumbItem id="uploads" avatar={defaultIcons.uploads} name={t('navigation.uploads')} />
  );
};
