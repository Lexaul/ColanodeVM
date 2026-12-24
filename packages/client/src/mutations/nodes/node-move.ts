export type NodeMoveMutationInput = {
  type: 'node.move';
  userId: string;
  nodeId: string;
  targetParentId: string;
};

export type NodeMoveMutationOutput = {
  moved: boolean;
  nodeId: string;
  oldParentId: string | null;
  newParentId: string;
  oldRootId: string;
  newRootId: string;
  movedIds: string[];
};

declare module '@colanode/client/mutations' {
  interface MutationMap {
    'node.move': {
      input: NodeMoveMutationInput;
      output: NodeMoveMutationOutput;
    };
  }
}
