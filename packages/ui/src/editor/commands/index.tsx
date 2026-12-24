import { EditorCommand, EditorCommandProps } from '@colanode/client/types';
import { BlockquoteCommand } from '@colanode/ui/editor/commands/blockquote';
import { BulletListCommand } from '@colanode/ui/editor/commands/bullet-list';
import { CodeBlockCommand } from '@colanode/ui/editor/commands/code-block';
import { DatabaseCommand } from '@colanode/ui/editor/commands/database';
import { DatabaseInlineCommand } from '@colanode/ui/editor/commands/database-inline';
import { DividerCommand } from '@colanode/ui/editor/commands/divider';
import { FileCommand } from '@colanode/ui/editor/commands/file';
import { FolderCommand } from '@colanode/ui/editor/commands/folder';
import { Heading1Command } from '@colanode/ui/editor/commands/heading1';
import { Heading2Command } from '@colanode/ui/editor/commands/heading2';
import { Heading3Command } from '@colanode/ui/editor/commands/heading3';
import { OrderedListCommand } from '@colanode/ui/editor/commands/ordered-list';
import { PageCommand } from '@colanode/ui/editor/commands/page';
import { ParagraphCommand } from '@colanode/ui/editor/commands/paragraph';
import { TableCommand } from '@colanode/ui/editor/commands/table';
import { TodoCommand } from '@colanode/ui/editor/commands/todo';

export type { EditorCommand, EditorCommandProps };

export {
  BlockquoteCommand,
  BulletListCommand,
  CodeBlockCommand,
  DividerCommand,
  FileCommand,
  FolderCommand,
  Heading1Command,
  Heading2Command,
  Heading3Command,
  OrderedListCommand,
  PageCommand,
  ParagraphCommand,
  TableCommand,
  TodoCommand,
  DatabaseCommand,
  DatabaseInlineCommand,
};

const COMMAND_KEY_MAP: Record<string, { nameKey: string; descriptionKey: string }> = {
  blockquote: { nameKey: 'editor.commands.blockquote', descriptionKey: 'editor.commands.blockquoteDesc' },
  'bullet-list': { nameKey: 'editor.commands.bulletList', descriptionKey: 'editor.commands.bulletListDesc' },
  'code-block': { nameKey: 'editor.commands.code', descriptionKey: 'editor.commands.codeDesc' },
  'database-inline': { nameKey: 'editor.commands.databaseInline', descriptionKey: 'editor.commands.databaseInlineDesc' },
  database: { nameKey: 'editor.commands.database', descriptionKey: 'editor.commands.databaseDesc' },
  divider: { nameKey: 'editor.commands.divider', descriptionKey: 'editor.commands.dividerDesc' },
  file: { nameKey: 'editor.commands.file', descriptionKey: 'editor.commands.fileDesc' },
  folder: { nameKey: 'editor.commands.folder', descriptionKey: 'editor.commands.folderDesc' },
  heading1: { nameKey: 'editor.commands.heading1', descriptionKey: 'editor.commands.heading1Desc' },
  heading2: { nameKey: 'editor.commands.heading2', descriptionKey: 'editor.commands.heading2Desc' },
  heading3: { nameKey: 'editor.commands.heading3', descriptionKey: 'editor.commands.heading3Desc' },
  'ordered-list': { nameKey: 'editor.commands.orderedList', descriptionKey: 'editor.commands.orderedListDesc' },
  page: { nameKey: 'editor.commands.page', descriptionKey: 'editor.commands.pageDesc' },
  paragraph: { nameKey: 'editor.commands.paragraph', descriptionKey: 'editor.commands.paragraphDesc' },
  table: { nameKey: 'editor.commands.table', descriptionKey: 'editor.commands.tableDesc' },
  todo: { nameKey: 'editor.commands.todo', descriptionKey: 'editor.commands.todoDesc' },
};

export const getCommandLabel = (
  command: EditorCommand,
  t: (key: string) => string
): string => {
  const mapped = COMMAND_KEY_MAP[command.key];
  return mapped ? t(mapped.nameKey) : command.name;
};

export const getCommandDescription = (
  command: EditorCommand,
  t: (key: string) => string
): string => {
  const mapped = COMMAND_KEY_MAP[command.key];
  return mapped ? t(mapped.descriptionKey) : command.description;
};
