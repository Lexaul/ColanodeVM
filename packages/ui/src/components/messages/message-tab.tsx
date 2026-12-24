import { MessageCircle } from 'lucide-react';

import { LocalMessageNode } from '@colanode/client/types';
import { useI18n } from '@colanode/ui/contexts/i18n';

interface MessageTabProps {
  message: LocalMessageNode;
}

export const MessageTab = ({ message }: MessageTabProps) => {
  const { t } = useI18n();
  return (
    <div className="flex items-center space-x-2" id={message.id}>
      <MessageCircle className="size-4" />
      <span>{t('chatChannels.message')}</span>
    </div>
  );
};
