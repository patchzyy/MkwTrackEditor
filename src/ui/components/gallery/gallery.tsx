// Dev-only page that renders every primitive in the Unreal theme, so the look can be judged
// without loading a track: http://127.0.0.1:<port>/src/ui/components/gallery/index.html
import {
  Box,
  Camera,
  ChevronsRight,
  Copy,
  Eye,
  FolderOpen,
  Globe,
  Grid3x3,
  Info,
  Layers,
  MousePointer2,
  Move3d,
  Play,
  Plus,
  Rotate3d,
  Save,
  Scale3d,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../styles.css';
import {
  Button,
  ColorField,
  ConfirmDialog,
  EmptyState,
  Field,
  FieldGroup,
  IconButton,
  LoadingOverlay,
  MenuSurface,
  NumberInput,
  Panel,
  PanelBody,
  PanelHeader,
  PanelSection,
  SegmentedControl,
  Select,
  Skeleton,
  StatusBar,
  Tabs,
  Toggle,
  Toolbar,
  ToolbarGroup,
  ToolbarSeparator,
  ToolbarSpacer,
  ToolButton,
  TreeView,
  VectorInput,
  type TreeNode,
} from '../index';

const TREE: TreeNode<null>[] = [
  {
    id: 'objects',
    label: 'Objects',
    icon: <Box size={13} />,
    detail: '55',
    children: [
      { id: 'kuribo', label: 'Goomba', icon: <Box size={13} />, detail: 'Enemy' },
      { id: 'itembox', label: 'Item Box', icon: <Box size={13} />, detail: 'Item' },
      { id: 'tree', label: 'Castle Tree', icon: <Box size={13} />, detail: 'Scenery' },
    ],
  },
  { id: 'routes', label: 'Enemy routes', icon: <ChevronsRight size={13} />, detail: '3', children: [] },
  { id: 'cams', label: 'Cameras', icon: <Camera size={13} />, detail: '12', children: [] },
];

function Gallery() {
  const [tab, setTab] = useState<'details' | 'world'>('details');
  const [bottom, setBottom] = useState<'content' | 'timeline' | 'issues'>('content');
  const [pos, setPos] = useState({ x: -12450.5, y: 1820, z: 3301.25 });
  const [speed, setSpeed] = useState(25);
  const [on, setOn] = useState(true);
  const [color, setColor] = useState<[number, number, number]>([240, 120, 40]);
  const [kind, setKind] = useState('goomba');
  const [mode, setMode] = useState<'lit' | 'unlit' | 'wire'>('lit');
  const [selected, setSelected] = useState<string | null>('itembox');
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['objects']));
  return (
    <div style={{ display: 'grid', gridTemplateRows: 'auto auto 1fr auto', height: '100vh', background: 'var(--surface-0)' }}>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', height: 28, padding: '0 8px', background: 'var(--menubar)', fontSize: 12 }}>
        {['File', 'Edit', 'View', 'Window', 'Help'].map((item) => (
          <span key={item}>{item}</span>
        ))}
      </div>
      <Toolbar label="Main" variant="bar">
        <ToolButton icon={<Save size={16} />} tooltip="Export" label="Export" />
        <ToolbarSeparator />
        <ToolButton icon={<MousePointer2 size={16} />} tooltip="Tools" label="Select" caret />
        <ToolButton icon={<Plus size={16} />} tooltip="Add" label="Add" caret />
        <Button variant="play" icon={<Play size={15} fill="currentColor" />} tooltip="Play" tooltipDescription="Drive the track in the viewport. Esc stops." shortcut="Alt+P" caret>
          Play
        </Button>
        <ToolbarSpacer />
        <ToolButton icon={<Eye size={16} />} tooltip="Game view" active />
        <ToolButton icon={<Settings size={16} />} tooltip="Settings" />
      </Toolbar>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 1, minHeight: 0, background: 'var(--gutter)' }}>
        <div style={{ display: 'grid', gridTemplateRows: '1fr 300px', gap: 1, minHeight: 0 }}>
          <div style={{ position: 'relative', background: '#6d8fae', minHeight: 0 }}>
            <div style={{ position: 'absolute', left: 8, top: 8, display: 'flex', gap: 6 }}>
              <Toolbar label="View" floating>
                <ToolButton icon={<Camera size={14} />} tooltip="Perspective" label="Perspective" caret />
                <ToolButton icon={<Layers size={14} />} tooltip="Lit" label="Lit" caret />
                <ToolButton icon={<Eye size={14} />} tooltip="Show" label="Show" caret />
              </Toolbar>
            </div>
            <div style={{ position: 'absolute', right: 8, top: 8 }}>
              <Toolbar label="Transform" floating>
                <ToolButton icon={<MousePointer2 size={14} />} tooltip="Select" active />
                <ToolButton icon={<Move3d size={14} />} tooltip="Move" />
                <ToolButton icon={<Rotate3d size={14} />} tooltip="Rotate" />
                <ToolButton icon={<Scale3d size={14} />} tooltip="Scale" />
                <ToolbarSeparator />
                <ToolButton icon={<Grid3x3 size={14} />} tooltip="Snap" label="10" />
              </Toolbar>
            </div>
            <div style={{ position: 'absolute', left: 8, bottom: 8, display: 'flex', gap: 8 }}>
              <SegmentedControl
                label="View mode"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'lit', label: 'Lit' },
                  { value: 'unlit', label: 'Unlit' },
                  { value: 'wire', label: 'Wireframe' },
                ]}
              />
              <span className="uiTooltip uiTooltip--rich" style={{ position: 'static', animation: 'none' }}>
                <span className="uiTooltipTitle">
                  <span className="uiTooltipLabel">Lens flare</span>
                </span>
                <span className="uiTooltipBody">Sun glare drawn over the screen when the camera faces it.</span>
              </span>
              <span className="uiTooltip" style={{ position: 'static', animation: 'none' }}>
                <span className="uiTooltipLabel">Undo</span>
                <span className="uiKbdSequence">
                  <kbd className="uiKbd">Ctrl</kbd>
                  <kbd className="uiKbd">Z</kbd>
                </span>
              </span>
            </div>
            <div style={{ position: 'absolute', left: 360, top: 120, width: 320, height: 200 }}>
              <LoadingOverlay title="Loading Z0.szs" detail="Building the scene" progress={0.4} />
            </div>
          </div>
          <Panel>
            <Tabs
              label="Bottom dock"
              variant="dock"
              value={bottom}
              onChange={setBottom}
              options={[
                { value: 'content', label: 'Content Browser', icon: <FolderOpen size={14} /> },
                { value: 'timeline', label: 'Camera Timeline', icon: <Camera size={14} /> },
                { value: 'issues', label: 'Issues', icon: <Info size={14} />, badge: 2 },
              ]}
              actions={<IconButton size="sm" variant="ghost" icon={<Upload size={13} />} tooltip="Import" />}
            />
            <PanelBody>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <div style={{ width: 120, height: 120 }}>
                  <Skeleton />
                </div>
                <EmptyState icon={<Search />} title="No assets match “goomb”" size="sm" />
                <EmptyState icon={<Box />} title="Nothing selected" description="Click something in the viewport or the Outliner." />
                <div style={{ display: 'flex', gap: 6 }}>
                  <Button>Cancel</Button>
                  <Button variant="primary">Export</Button>
                  <Button variant="ghost" icon={<Copy size={14} />}>
                    Duplicate
                  </Button>
                  <Button variant="danger" icon={<Trash2 size={14} />}>
                    Delete
                  </Button>
                  <Button size="sm" disabled disabledReason="Nothing to undo">
                    Undo
                  </Button>
                </div>
              </div>
            </PanelBody>
          </Panel>
        </div>
        <div style={{ display: 'grid', gridTemplateRows: '260px 1fr', gap: 1, minHeight: 0 }}>
          <Panel>
            <PanelHeader title="Outliner" icon={<Globe size={14} />} actions={<IconButton size="sm" variant="ghost" icon={<SlidersHorizontal size={13} />} tooltip="Filters" />} />
            <TreeView
              label="Outliner"
              nodes={TREE}
              selectedId={selected}
              onSelect={(id) => setSelected(id)}
              expandedIds={expanded}
              onChangeExpanded={setExpanded}
              column="eye"
            />
          </Panel>
          <Panel>
            <Tabs
              label="Right dock"
              variant="dock"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'details', label: 'Details' },
                { value: 'world', label: 'World' },
              ]}
            />
            <PanelBody flush>
              <PanelSection title="Transform">
                <FieldGroup>
                  <Field label="Location" asGroup onReset={() => setPos({ x: 0, y: 0, z: 0 })}>
                    <VectorInput label="Location" value={pos} onChange={setPos} />
                  </Field>
                  <Field label="Speed" help="How fast it walks along its route." hint="km/h" onReset={() => setSpeed(25)}>
                    <NumberInput label="Speed" value={speed} onChange={setSpeed} min={0} max={200} />
                  </Field>
                </FieldGroup>
              </PanelSection>
              <PanelSection title="Object">
                <FieldGroup>
                  <Field label="Kind">
                    <Select
                      label="Kind"
                      value={kind}
                      onChange={setKind}
                      size="sm"
                      options={[
                        { value: 'goomba', label: 'Goomba' },
                        { value: 'itembox', label: 'Item Box' },
                        { value: 'thwomp', label: 'Thwomp' },
                      ]}
                    />
                  </Field>
                  <Field label="Visible in time trials">
                    <Toggle label="Visible" hideLabel checked={on} onChange={setOn} />
                  </Field>
                  <Field label="Tint" asGroup>
                    <ColorField label="Tint" value={color} onChange={setColor} />
                  </Field>
                </FieldGroup>
              </PanelSection>
              <PanelSection title="Advanced" defaultOpen={false}>
                <p>hidden</p>
              </PanelSection>
            </PanelBody>
          </Panel>
        </div>
      </div>
      <StatusBar message="Loaded Z0.szs" stats={[{ id: 'issues', label: 'Issues', value: '0' }, { id: 'fps', label: 'FPS', value: '60' }]} />
      <MenuSurface
        anchor={{ top: 120, left: 700, bottom: 120 }}
        label="File"
        onClose={() => {}}
        sections={[
          {
            id: 'open',
            title: 'Open',
            items: [
              { id: 'open', label: 'Open track…', icon: <FolderOpen size={14} />, shortcut: 'Ctrl+O' },
              { id: 'recent', label: 'Recent tracks', disabled: true, disabledReason: 'None yet' },
            ],
          },
          {
            id: 'save',
            title: 'Save',
            items: [
              { id: 'export', label: 'Export track', icon: <Save size={14} />, shortcut: 'Ctrl+S' },
              { id: 'grid', label: 'Show grid', checked: true },
              { id: 'del', label: 'Delete', icon: <Trash2 size={14} />, danger: true, shortcut: 'Delete' },
            ],
          },
        ]}
      />
      {window.location.hash === '#confirm' && (
        <ConfirmDialog
          title="Export with problems?"
          confirmLabel="Export anyway"
          extraLabel="Show me"
          items={['Checkpoint group 3 has no next group', 'Respawn 2 is under the track']}
          onConfirm={() => {}}
          onCancel={() => {}}
          onExtra={() => {}}
        >
          The track has two problems that can crash the game.
        </ConfirmDialog>
      )}
      <div className="uiToastViewport">
        <div className="uiToast" data-tone="success">
          <span className="uiToastIcon">
            <Info size={15} />
          </span>
          <span className="uiToastCopy">
            <span className="uiToastTitle">Exported Z0.szs</span>
            <span className="uiToastDetail">46 files written</span>
          </span>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
