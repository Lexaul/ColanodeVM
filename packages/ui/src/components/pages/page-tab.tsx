import { LocalPageNode } from '@colanode/client/types';
import { Tab } from '@colanode/ui/components/layouts/tabs/tab';
import { useI18n } from '@colanode/ui/contexts/i18n';

interface PageTabProps {
  page: LocalPageNode;
}

export const PageTab = ({ page }: PageTabProps) => {
  const { t } = useI18n();
  const name =
    page.name && page.name.length > 0 ? page.name : t('common.untitled');
  return <Tab id={page.id} avatar={page.avatar} name={name} />;
};
