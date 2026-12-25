export interface TransferNodeEntry {
  id: string;
  parentId: string | null;
  type: 'page' | 'folder';
  name: string;
  avatar?: string | null;
}

export interface TransferDocumentEntry {
  nodeId: string;
  content: unknown;
}

export interface TransferFileEntry {
  id: string;
  parentId: string;
  name: string;
  originalName: string;
  mimeType: string;
  extension: string;
  subtype: string;
  size: number;
  dataBase64: string;
}

export interface TransferBundle {
  format: 'colanode-transfer';
  version: 1;
  exportedAt: string;
  sourceWorkspaceId: string;
  rootName: string;
  nodes: TransferNodeEntry[];
  documents: TransferDocumentEntry[];
  files: TransferFileEntry[];
}

export type TransferExportMutationInput = {
  type: 'workspace.transfer.export';
  userId: string;
  nodeId: string;
};

export type TransferExportMutationOutput = {
  filename: string;
  bundle: TransferBundle;
  skippedFiles: number;
};

export type TransferImportMutationInput = {
  type: 'workspace.transfer.import';
  userId: string;
  targetParentId: string;
  bundle: TransferBundle;
};

export type TransferImportMutationOutput = {
  rootNodeId: string;
  importedNodes: number;
  importedFiles: number;
  skippedFiles: number;
};

declare module '@colanode/client/mutations' {
  interface MutationMap {
    'workspace.transfer.export': {
      input: TransferExportMutationInput;
      output: TransferExportMutationOutput;
    };
    'workspace.transfer.import': {
      input: TransferImportMutationInput;
      output: TransferImportMutationOutput;
    };
  }
}
