import { MessageCircle } from 'lucide-react';
import { useI18n } from '@colanode/ui/contexts/i18n';

interface MessageContainerTabProps {
  messageId: string;
}

export const MessageContainerTab = ({
  messageId,
}: MessageContainerTabProps) => {
  const { t } = useI18n();
  return (
    <div className="flex items-center space-x-2" id={messageId}>
      <MessageCircle className="size-4" />
      <span>{t('chatChannels.message')}</span>
    </div>
  );
};
