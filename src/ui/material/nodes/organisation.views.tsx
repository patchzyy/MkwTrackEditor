// Organisation nodes, view half: the reroute dot, and the named reroutes' tag strip and settings.

import { useEffect, useState, type CSSProperties } from 'react';
import type { GraphNode, ShaderGraph } from '../../../lib/gxMaterial/types';
import { Field, FieldGroup, Select } from '../../components';
import { socketType } from '../graphModel';
import { GRAPH_TAG_COLOURS, REROUTE_SIZE, namedRerouteDeclarations } from './organisation';
import { socketTypeStyle } from './uiRegistry';
import { defineNodeViews, type NodeShellProps, type NodeViewDef } from './viewTypes';

/**
 * A reroute is a dot on the wire, Unreal-style: drag the dot to move it, drag from its left or
 * right edge to wire it. It takes the colour of whatever flows through it.
 */
function RerouteShell({ node, graph, selected, shake, diagnostics, connected, onPointerDownNode, onPointerDownSocket }: NodeShellProps<'reroute'>) {
  const style = socketTypeStyle(socketType(graph, node.id, 'out', 'output'));
  const problem = diagnostics.find((entry) => entry.severity === 'error') ?? diagnostics[0];
  return (
    <div
      className={['graphReroute', selected && 'selected', shake && 'shake', problem && 'invalid'].filter(Boolean).join(' ')}
      style={{ left: node.x, top: node.y, width: REROUTE_SIZE, height: REROUTE_SIZE, '--pin': style.colour } as CSSProperties}
      data-node={node.id}
      data-node-type="reroute"
      title={problem?.message ?? 'Reroute: drag to move it, drag from its edge to wire it.'}
      onPointerDown={(event) => onPointerDownNode(event, node.id)}
    >
      <i className={connected.has(`${node.id}|in|input`) || connected.has(`${node.id}|out|output`) ? 'graphRerouteDot wired' : 'graphRerouteDot'} />
      <span
        className="graphReroutePin graphReroutePin--in"
        data-socket={`${node.id}|in|input`}
        onPointerDown={(event) => onPointerDownSocket(event, node.id, 'in', 'input')}
      />
      <span
        className="graphReroutePin graphReroutePin--out"
        data-socket={`${node.id}|out|output`}
        onPointerDown={(event) => onPointerDownSocket(event, node.id, 'out', 'output')}
      />
    </div>
  );
}

/** The tag colour of a named reroute, or of the declaration a usage reads. */
function tagColour(node: GraphNode, graph: ShaderGraph): string {
  const declaration = node.type === 'namedRerouteUsage' ? graph.nodes.find((entry) => entry.id === node.declaration) : node;
  const index = declaration?.type === 'namedReroute' ? declaration.color ?? 0 : 0;
  return GRAPH_TAG_COLOURS[index]?.css ?? GRAPH_TAG_COLOURS[0].css;
}

/** A name typed into a local draft and written on blur or Enter, so a word is one undo step. */
function NameInput({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      className="materialTextInput"
      type="text"
      value={draft}
      aria-label="Name"
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={() => {
        const name = draft.trim();
        if (name && name !== value) onCommit(name);
        else setDraft(value);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          setDraft(value);
          event.stopPropagation();
        }
      }}
    />
  );
}

const COLOUR_OPTIONS = GRAPH_TAG_COLOURS.map((entry, index) => ({ value: String(index), label: entry.name }));

export const ORGANISATION_NODE_VIEWS: readonly NodeViewDef[] = [
  defineNodeViews({ type: 'reroute', Shell: RerouteShell }),
  defineNodeViews({
    type: 'namedReroute',
    Card: ({ node, graph }) => <span className="graphNamedRerouteTag" style={{ background: tagColour(node, graph) }} aria-hidden="true" />,
    Settings: ({ node, graph, patch }) => {
      const readers = graph.nodes.filter((entry) => entry.type === 'namedRerouteUsage' && entry.declaration === node.id).length;
      return (
        <FieldGroup>
          <Field label="Name" help="What its usages are called. Wire something in here, then read it anywhere with a Named reroute usage.">
            <NameInput value={node.name} onCommit={(name) => patch({ name })} />
          </Field>
          <Field label="Colour">
            <Select label="Colour" size="sm" value={String(node.color ?? 0)} options={COLOUR_OPTIONS} onChange={(value) => patch({ color: Number(value) })} />
          </Field>
          <Field label="Read by">
            <span className="graphDetailsWired">{readers === 0 ? 'No usages yet.' : `${readers} usage${readers === 1 ? '' : 's'}`}</span>
          </Field>
        </FieldGroup>
      );
    },
  }),
  defineNodeViews({
    type: 'namedRerouteUsage',
    Card: ({ node, graph }) => <span className="graphNamedRerouteTag" style={{ background: tagColour(node, graph) }} aria-hidden="true" />,
    Settings: ({ node, graph, patch }) => {
      const declarations = namedRerouteDeclarations(graph);
      const options = declarations.map((entry) => ({ value: entry.id, label: entry.name || 'Named reroute' }));
      const missing = !declarations.some((entry) => entry.id === node.declaration);
      return (
        <FieldGroup>
          <Field label="Reads" help="Which Named reroute this stands for. It carries whatever is wired into that one.">
            {options.length === 0 ? (
              <span className="graphDetailsWired">Add a Named reroute first, then pick it here.</span>
            ) : (
              <Select
                label="Reads"
                size="sm"
                value={missing ? '' : node.declaration}
                options={missing ? [{ value: '', label: 'Pick one…' }, ...options] : options}
                onChange={(value) => patch({ declaration: value })}
              />
            )}
          </Field>
        </FieldGroup>
      );
    },
  }),
];
