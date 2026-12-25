export type NodeDuplicateMutationInput = {
  type: 'node.duplicate';
  userId: string;
  nodeId: string;
  targetParentId?: string;
};

export type NodeDuplicateMutationOutput = {
  id: string;
  rootId: string;
};

declare module '@colanode/client/mutations' {
  interface MutationMap {
    'node.duplicate': {
      input: NodeDuplicateMutationInput;
      output: NodeDuplicateMutationOutput;
    };
  }
}
