import {
  Activity,
  ChevronsRight,
  Circle,
  Flame,
  Gem,
  Leaf,
  MonitorPlay,
  Nut,
  GlassWater,
  Layers,
  Lightbulb,
  PaintBucket,
  Scissors,
  Spline,
  Square,
  Waves,
  type LucideIcon,
} from 'lucide-react';
import type { ShaderGraphPreset } from '../../lib/gxMaterial';
import type { ReactNode } from 'react';
import { Tooltip } from '../components';

const LOOK_ICONS: Record<string, LucideIcon> = {
  standard: Circle,
  flat: Square,
  cutout: Scissors,
  glass: GlassWater,
  shiny: Gem,
  glow: Lightbulb,
  'light-beam': Flame,
  scrolling: ChevronsRight,
  pulse: Activity,
  'two-textures': Layers,
  water: Waves,
  metal: Nut,
  lava: Flame,
  grass: Leaf,
  sign: MonitorPlay,
  'solid-colour': PaintBucket,
};

export function lookIcon(id: string | null): LucideIcon {
  return (id && LOOK_ICONS[id]) || Spline;
}

export interface LookGalleryProps {
  swatch?: (look: ShaderGraphPreset) => ReactNode;
  looks: readonly ShaderGraphPreset[];
  /** The look the material matches; null shows a highlighted "Custom" tile. */
  current: ShaderGraphPreset | null;
  onApply: (look: ShaderGraphPreset) => void;
  disabled?: boolean;
  /** Smaller tiles for the level editor's Details. */
  compact?: boolean;
}

/** One-click looks as a grid of tiles, Blueprint style. Each tile's tooltip says what it is for. */
export function LookGallery({ looks, current, onApply, disabled = false, compact = false, swatch }: LookGalleryProps) {
  return (
    <div className={compact ? 'lookGallery is-compact' : 'lookGallery'} role="radiogroup" aria-label="Look">
      {current === null && (
        <Tooltip label="Made by hand in the shader graph" side="bottom">
          <span className="lookTile is-active is-custom" role="radio" aria-checked="true">
            <Spline size={compact ? 14 : 16} aria-hidden="true" />
            <span className="lookTileName">Custom</span>
          </span>
        </Tooltip>
      )}
      {looks.map((look) => {
        const Icon = lookIcon(look.id);
        const active = current?.id === look.id;
        return (
          <Tooltip key={look.id} label={look.description} side="bottom">
            <button
              type="button"
              role="radio"
              aria-checked={active}
              className={active ? 'lookTile is-active' : 'lookTile'}
              data-look={look.id}
              disabled={disabled}
              onClick={() => {
                if (!active) onApply(look);
              }}
            >
              {swatch?.(look) ?? <Icon size={compact ? 14 : 16} aria-hidden="true" />}
              <span className="lookTileName">{look.title}</span>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
