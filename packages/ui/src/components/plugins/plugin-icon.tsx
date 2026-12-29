import {
  BarChart3,
  BookOpen,
  Bot,
  Database,
  FileText,
  Globe,
  Image,
  Languages,
  type LucideIcon,
  MessageSquare,
  Puzzle,
  Search,
  Shield,
  Sparkles,
  Terminal,
  Wrench,
  Zap,
} from 'lucide-react';

const PLUGIN_ICONS: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  bot: Bot,
  puzzle: Puzzle,
  search: Search,
  wrench: Wrench,
  'file-text': FileText,
  'bar-chart': BarChart3,
  shield: Shield,
  globe: Globe,
  terminal: Terminal,
  database: Database,
  zap: Zap,
  'book-open': BookOpen,
  image: Image,
  languages: Languages,
  'message-square': MessageSquare,
};

export const getPluginIconComponent = (name: string): LucideIcon => {
  if (Object.prototype.hasOwnProperty.call(PLUGIN_ICONS, name)) {
    return PLUGIN_ICONS[name]!;
  }
  return Puzzle;
};

export const PluginIcon = ({
  name,
  className,
}: {
  name: string;
  className?: string;
}) => {
  const Icon = getPluginIconComponent(name);
  return <Icon className={className} />;
};
