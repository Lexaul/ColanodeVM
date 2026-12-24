import { TabItem } from '@colanode/ui/components/layouts/tabs/tab-item';
import { useI18n } from '@colanode/ui/contexts/i18n';
import { defaultIcons } from '@colanode/ui/lib/assets';

export const AppAppearanceTab = () => {
  const { t } = useI18n();
  return (
    <TabItem
      id="appearance"
      avatar={defaultIcons.appearance}
      name={t('appSettings.appearance')}
    />
  );
};
