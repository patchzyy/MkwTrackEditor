// Studio keeps drafts separate from committed graphs, so a drag only records its final value.
import { useCallback } from 'react';
import type { GraphEditOptions } from './GraphEditor';
import type { GraphNodeChange } from './AnimationNodeDetails';
import type { EditorShaderGraph } from './graphModel';

export type SetGraph = (next: EditorShaderGraph, options?: GraphEditOptions & { edited?: boolean }) => void;

export function useNodeChange(graph: EditorShaderGraph | null, setGraph: SetGraph): GraphNodeChange {
  return useCallback<GraphNodeChange>(
    (next, options = {}) => {
      if (!graph) return;
      const updated = { ...graph, nodes: graph.nodes.map((node) => (node.id === next.id ? next : node)) };
      const { transient, ...edit } = options;
      setGraph(updated, { ...edit, record: !transient });
    },
    [graph, setGraph],
  );
}
