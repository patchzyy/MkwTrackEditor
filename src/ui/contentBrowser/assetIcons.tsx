import {
  Archive,
  BrickWall,
  CableCar,
  Camera,
  Cloud,
  CloudFog,
  Droplets,
  Flashlight,
  Leaf,
  Megaphone,
  PartyPopper,
  Siren,
  Snowflake,
  Split,
  Spline,
  Route,
  LifeBuoy,
  FlagTriangleRight,
  Swords,
  Waves,
  ArrowUpDown,
  Box,
  Bug,
  Car,
  CircleHelp,
  Clock,
  Construction,
  Flag,
  Flame,
  Folder,
  Gift,
  Image as ImageIcon,
  Library,
  MapPin,
  Package,
  Palette,
  Rocket,
  Scan,
  Shapes,
  Sparkles,
  Star,
  Sun,
  TreePine,
  Users,
  Volume2,
  type LucideIcon,
} from 'lucide-react';
import type { AppendableKmpSection } from '../../lib/kmp';
import { getObjectInfo } from '../objects/objectInfo';
import type { AssetType } from './browserEntries';
import type { BrowserFolderIcon } from './browserFolders';

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  'Item boxes': Gift,
  Enemies: Bug,
  Hazards: Flame,
  Obstacles: Construction,
  Vehicles: Car,
  'Moving platforms': ArrowUpDown,
  'Boosts and cannons': Rocket,
  Scenery: TreePine,
  'Crowds and signs': Users,
  Effects: Sparkles,
  Sound: Volume2,
  Helpers: Scan,
  Unused: Archive,
  Other: CircleHelp,
};

/** Objects without a model whose own icon says more than their category's, by family key. */
const FAMILY_ICONS: Record<string, LucideIcon> = {
  'sound-water': Waves,
  'sound-crowd': Megaphone,
  splash: Droplets,
  'chimney-smoke': Cloud,
  spotlight: Flashlight,
  waterfall: Droplets,
  'camera-flash': Camera,
  'falling-leaves': Leaf,
};

/** The same, by object id. */
const OBJECT_ICONS: Record<number, LucideIcon> = {
  0x01: BrickWall, // invisible wall
  0x03: Sun, // lens flare
  0x0c: Volume2,
  0x10: CableCar,
  0x12: Flame, // re-entry burn
  0x14: Split, // CPU route switch
  0x17: Snowflake, // freezing water
  0x66: BrickWall, // pole collision
  0x6f: Sun,
  0x16a: PartyPopper, // fireworks
  0x175: Leaf,
  0x178: Sun,
  0x183: CloudFog, // factory steam
  0x184: Siren,
  0x2bf: Flame, // torch
  0x2ce: CloudFog, // volcano smoke
  0x2d8: PartyPopper,
  0x2de: Flame, // lava fall
  0x2e5: PartyPopper, // confetti
  0x2ee: Flame, // embers
  0x2ef: Snowflake,
};

export function categoryIcon(category: string): LucideIcon {
  return CATEGORY_ICONS[category] ?? CircleHelp;
}

export function objectIcon(objectId: number, category: string): LucideIcon {
  return OBJECT_ICONS[objectId] ?? FAMILY_ICONS[getObjectInfo(objectId).family] ?? categoryIcon(category);
}

const MARKER_ICONS: Partial<Record<AppendableKmpSection, LucideIcon>> = {
  KTPT: Flag,
  CKPT: FlagTriangleRight,
  ENPT: Route,
  ITPT: Spline,
  POTI: ArrowUpDown,
  AREA: Box,
  CAME: Camera,
  JGPT: LifeBuoy,
  CNPT: Rocket,
  MSPT: Swords,
};

export function markerIcon(section: AppendableKmpSection): LucideIcon {
  return MARKER_ICONS[section] ?? MapPin;
}

export const ASSET_TYPE_ICONS: Record<AssetType, LucideIcon> = {
  object: Shapes,
  marker: MapPin,
  model: Box,
  material: Palette,
  texture: ImageIcon,
  library: Package,
};

const FOLDER_ICONS: Record<BrowserFolderIcon, LucideIcon> = {
  objects: Folder,
  favourites: Star,
  recent: Clock,
  placed: MapPin,
  category: Folder,
  markers: Flag,
  track: Folder,
  models: Box,
  materials: Palette,
  textures: ImageIcon,
  library: Library,
};

export function folderIcon(icon: BrowserFolderIcon, category?: string): LucideIcon {
  return icon === 'category' && category ? categoryIcon(category) : FOLDER_ICONS[icon];
}
