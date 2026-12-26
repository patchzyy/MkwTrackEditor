import { useEffect, useState } from 'react';
import type { GraphNode, GxMaterialDoc } from '../../lib/gxMaterial';
import { inlineLiteralRange, withInlineValue } from '../../lib/gxMaterial/graphLiterals';
import { Field, FieldGroup, Select, Toggle } from '../components';
import { OUTPUT_REGISTER_OPTIONS } from './gxOptions';
import {
  NODE_SUMMARY,
  inlineValue,
  inputSource,
  isStepNode,
  nodeCaption,
  nodeSocketLabel,
  nodeSpec,
  nodeTitle,
  socketType,
  unusedNote,
  type EditorShaderGraph,
} from './graphModel';
import { InlineValueField } from './InlineValueEditor';
import { nodeViews } from './nodes/views';
import { canExposeParameter, defaultParameterName } from './parameters';

export interface GraphNodeDetailsProps {
  node: GraphNode;
  graph: EditorShaderGraph;
  doc: GxMaterialDoc | null;
  /** Called with the whole replacement node; the host swaps it into the graph and records history. */
  onChangeNode: (next: GraphNode, options?: { transient?: boolean }) => void;
  /** Draws the node's title and one-line description. Off when the host already shows them. */
  showHeader?: boolean;
}

/**
 * Everything a graph node can be set to, for the Details panel. The node card on the canvas is
 * kept small, Unreal-style — a title, its pins and a thumbnail or swatch — and every setting that
 * would make it big lives here instead: which slot or channel it reads, the scale and bias, the
 * comparison, where a step stores its result, the warp setup, and again the inline values of its
 * unwired inputs.
 *
 * The node's own fields come from the node registry (`NodeViewDef.Settings`, in the type's area
 * file); the inputs, "Store result in" and the note are the same for every node and drawn here.
 *
 * A texture node's layer (the image, its wrapping and filtering) is the host's to show above
 * this; here are only the node's own fields, which texture slot it samples and with which UV set.
 */
export function GraphNodeDetails({ node, graph, doc, onChangeNode, showHeader = true }: GraphNodeDetailsProps) {
  const patch = (fields: Partial<GraphNode>) => onChangeNode({ ...node, ...fields } as GraphNode);
  const caption = nodeCaption(node, doc);
  const spec = nodeSpec(node.type);
  // A raw stage's inputs only order it; a comment has none.
  const inputs = node.type === 'rawStage' || node.type === 'comment' ? [] : spec.inputs;
  const Settings = nodeViews(node.type)?.Settings;

  return (
    <div className="graphDetails">
      {showHeader && (
        <div className="graphDetailsHeader">
          <strong>{nodeTitle(node, graph, doc)}{caption ? <span> · {caption}</span> : null}</strong>
          <p>{NODE_SUMMARY[node.type]}</p>
        </div>
      )}

      {node.unusedResult && <p className="graphDetailsNote">{unusedNote(node)}</p>}

      {Settings && <Settings node={node} graph={graph} doc={doc} patch={patch} onChangeNode={onChangeNode} />}

      {inputs.length > 0 && (
        <FieldGroup title="Inputs">
          {inputs.map((input) => {
            const edge = inputSource(graph, node.id, input.name);
            const source = edge ? graph.nodes.find((entry) => entry.id === edge.from.node) : null;
            const value = inlineValue(node, input.name);
            const label = nodeSocketLabel(node, input.name, doc);
            return (
              <Field key={input.name} label={label} asGroup>
                {source && edge ? (
                  <span className="graphDetailsWired">Wired from {nodeTitle(source, graph, doc)} · {nodeSocketLabel(source, edge.from.socket, doc)}</span>
                ) : value !== null ? (
                  <InlineValueField
                    label={label}
                    value={value}
                    allowColor={socketType(graph, node.id, input.name, 'input') === 'rgb'}
                    {...inlineLiteralRange(node, input.name)}
                    onChange={(next) => onChangeNode(withInlineValue(node, input.name, next))}
                  />
                ) : input.type === 'uv' ? (
                  <span className="graphDetailsWired">Not wired — the mesh's own UVs, unmoved.</span>
                ) : (
                  <span className="graphDetailsWired">Not wired — reads nothing until something is.</span>
                )}
              </Field>
            );
          })}
        </FieldGroup>
      )}

      {isStepNode(node) && (
        <FieldGroup title="Result">
          <Field label="Store result in" help="Almost always the working slot. Pick a stored slot when a later step has to read this value after something else has overwritten the working slot.">
            <Select
              label="Store result in"
              size="sm"
              value={String((node as { outputRegister?: 'prev' | 0 | 1 | 2 }).outputRegister ?? 'prev')}
              options={OUTPUT_REGISTER_OPTIONS}
              onChange={(value) => patch({ outputRegister: value === 'prev' ? 'prev' : (Number(value) as 0 | 1 | 2) } as Partial<GraphNode>)}
            />
          </Field>
        </FieldGroup>
      )}

      {canExposeParameter(node) && (
        <FieldGroup title="Parameter">
          <Field label="Expose" asGroup help="A parameter is listed by name at the top of the material's Details, so it can be changed without opening the graph.">
            <Toggle
              label="List it in the material's Parameters"
              variant="checkbox"
              checked={node.parameter !== undefined}
              onChange={(on) => patch({ parameter: on ? { name: defaultParameterName(graph, node) } : undefined } as Partial<GraphNode>)}
            />
          </Field>
          {node.parameter && (
            <>
              <Field label="Name" help="Nodes with the same name share one row and one value.">
                <NoteInput key={`${node.id}:name`} value={node.parameter.name} placeholder="Name" onCommit={(name) => patch({ parameter: { ...node.parameter!, name: name.trim() || defaultParameterName(graph, node) } } as Partial<GraphNode>)} />
              </Field>
              <Field label="Group" help="Parameters with the same group are listed together.">
                <NoteInput key={`${node.id}:group`} value={node.parameter.group ?? ''} placeholder="No group" onCommit={(group) => patch({ parameter: { ...node.parameter!, group: group.trim() || undefined } } as Partial<GraphNode>)} />
              </Field>
              <Field label="Description" help="Shown when hovering the parameter's name.">
                <NoteInput key={`${node.id}:description`} value={node.parameter.description ?? ''} placeholder="What it is for" onCommit={(description) => patch({ parameter: { ...node.parameter!, description: description.trim() || undefined } } as Partial<GraphNode>)} />
              </Field>
            </>
          )}
        </FieldGroup>
      )}

      {node.type !== 'comment' && (
        <FieldGroup>
          <Field label="Note" help="Shown under the node's title. Never becomes anything in the material.">
            <NoteInput
              key={node.id}
              value={node.label ?? ''}
              onCommit={(label) => patch({ label: label || undefined })}
            />
          </Field>
        </FieldGroup>
      )}
    </div>
  );
}

/**
 * The note is typed into a local draft and written on blur or Enter, so a sentence is one undo
 * step rather than one per keystroke. Esc throws the draft away.
 */
function NoteInput({ value, onCommit, placeholder = 'Add a note' }: { value: string; onCommit: (value: string) => void; placeholder?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <input
      className="materialTextInput"
      type="text"
      value={draft}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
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
