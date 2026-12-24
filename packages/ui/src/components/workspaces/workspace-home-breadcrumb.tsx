import { BreadcrumbItem } from '@colanode/ui/components/layouts/containers/breadcrumb-item';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { defaultIcons } from '@colanode/ui/lib/assets';

export const WorkspaceHomeBreadcrumb = () => {
  const { t } = useI18n();
  return (
    <BreadcrumbItem
      id="home"
      avatar={defaultIcons.home}
      name={t('common.home')}
    />
  );
};
