import { ChevronRight, Plus } from 'lucide-react';
import type { GxMaterialDoc } from '../../../lib/gxMaterial';
import { Button } from '../../components';
import { DetailsCategory } from '../../inspector/PropertySheet';
import { coordinateChain, describeCoordinateChain } from '../animationModel';
import { addNodeWired, createNode, nodeSpec, type EditorGraphNode, type EditorShaderGraph } from '../graphModel';

/**
 * Where a texture sits and how it moves, read off the coordinate nodes wired into its UV input:
 * "UV set 1 · ×2 tiling", "Scrolls 0.1 tiles/s →". Each line selects its node, so the place to
 * change it is one click away, and the buttons insert the common ones into the chain. Nothing here
 * edits the material directly — the graph owns the coordinates, and two editors of the same value
 * would only fight.
 */
export function CoordinatesCategory({
  node,
  graph,
  doc,
  onChangeGraph,
  onSelectNodes,
}: {
  node: Extract<EditorGraphNode, { type: 'texture' }>;
  graph: EditorShaderGraph;
  doc: GxMaterialDoc;
  onChangeGraph?: (next: EditorShaderGraph) => void;
  onSelectNodes?: (nodeIds: string[]) => void;
}) {
  const chain = coordinateChain(graph, node.id);
  const lines = describeCoordinateChain(chain, node.texCoord);
  const has = (type: EditorGraphNode['type']) => chain.some((entry) => entry.type === type);
  const insert = (type: 'texCoord' | 'panner' | 'rotator') => {
    if (!onChangeGraph) return;
    const created = createNode(type, node.x, node.y, { doc, graph });
    // Tiling belongs at the start of the chain; motion goes right before the texture.
    const upstream = chain[chain.length - 1];
    const upstreamTakesUv = upstream !== undefined && nodeSpec(upstream.type).inputs.some((socket) => socket.type === 'uv');
    const target = type === 'texCoord' && upstreamTakesUv ? upstream.id : node.id;
    onChangeGraph(addNodeWired(graph, created, { node: target, socket: 'uv', side: 'input' }).graph);
    onSelectNodes?.([created.id]);
  };
  return (
    <DetailsCategory name="Coordinates" help="Where the texture sits on the surface and how it moves. These are nodes wired into the texture's UV input in the shader graph.">
      <ul className="detailsCoordList">
        {lines.map((line, index) => (
          <li key={line.nodeId ?? index}>
            {line.nodeId && onSelectNodes ? (
              <button type="button" className="detailsCoordLine" title="Show this node's settings" onClick={() => onSelectNodes([line.nodeId!])}>
                <span>{line.text}</span>
                <ChevronRight size={12} aria-hidden="true" />
              </button>
            ) : (
              <span className="detailsCoordLine">{line.text}</span>
            )}
          </li>
        ))}
      </ul>
      {onChangeGraph && (!has('texCoord') || !has('panner') || !has('rotator')) && (
        <div className="detailsCoordAdd">
          {!has('texCoord') && (
            <Button size="sm" variant="ghost" icon={<Plus size={13} />} tooltip="Add a Texture coordinate node: tiling, offset, rotation, or a reflection" onClick={() => insert('texCoord')}>
              Tiling
            </Button>
          )}
          {!has('panner') && (
            <Button size="sm" variant="ghost" icon={<Plus size={13} />} tooltip="Add a Panner node: scroll the texture at a steady speed" onClick={() => insert('panner')}>
              Scroll
            </Button>
          )}
          {!has('rotator') && (
            <Button size="sm" variant="ghost" icon={<Plus size={13} />} tooltip="Add a Rotator node: spin the texture at a steady speed" onClick={() => insert('rotator')}>
              Spin
            </Button>
          )}
        </div>
      )}
    </DetailsCategory>
  );
}
