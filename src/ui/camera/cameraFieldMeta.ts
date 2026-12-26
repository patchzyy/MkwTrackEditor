// Labels, hints and per-type field relevance for camera Details.
//
// Pure data + small predicates so the inspector components stay declarative and so the wording
// can be checked by tests. Nothing here mentions a KMP section code.

import { CAMERA_TYPES, type CameraTypeInfo } from '../../lib/cameraPreview';

/** Which inspector fields a camera type actually reads. */
export interface CameraFieldRelevance {
  /** The camera's own position in the world. Player-following cameras ignore it. */
  position: boolean;
  rotation: boolean;
  /** A POTI route the camera position follows. */
  route: boolean;
  /** The shot length. Only the opening pans use it. */
  duration: boolean;
  /** Hand-over to the next camera. Only the opening pans use it. */
  nextCamera: boolean;
  /** Zoom start/end and zoom speed. */
  zoom: boolean;
  /** The moving look-at point. */
  viewEnd: boolean;
  /** How fast the camera travels along its route. */
  moveSpeed: boolean;
}

/**
 * Types 0-3 are runtime cameras: the game aims them at the player, so most of the pan fields do
 * nothing. Types 4-6 are the opening pans and use everything.
 */
export function getCameraFieldRelevance(type: number): CameraFieldRelevance {
  const opening = type === 4 || type === 5 || type === 6;
  const routed = type === 2 || type === 5 || type === 6;
  return {
    position: type !== 3,
    rotation: opening,
    route: routed,
    duration: opening,
    nextCamera: opening,
    zoom: opening || type === 0,
    viewEnd: opening,
    moveSpeed: routed,
  };
}

/** What the "view start" point means for this camera type, in the user's words. */
export function getViewStartLabel(type: number): string {
  if (type === 3) return 'Offset from the player';
  if (type === 1) return 'Camera position';
  return 'Looks at';
}

export function getViewStartHint(type: number): string {
  if (type === 3) return 'How far behind and above the player the camera sits, in track units.';
  if (type === 1) return 'Where this camera sits while it watches the player.';
  if (type === 2) return 'Where the camera starts looking before the player takes over the aim.';
  return 'The point the shot looks at when it begins.';
}

export interface CameraTypeOption {
  value: number;
  label: string;
  description: string;
  usage: CameraTypeInfo['usage'];
}

/** What each camera type is for, in the words the role picker and the Details header use. */
const CAMERA_ROLES: Record<number, { label: string; description: string }> = {
  0: { label: 'Finish line', description: 'Watches the player cross the finish line from its look-at offset.' },
  1: { label: 'Fixed, watches the player', description: 'A replay camera that stays put and turns to follow the player.' },
  2: { label: 'On a route, watches the player', description: 'A replay camera that slides along its route while turning to follow the player.' },
  3: { label: 'Follows the kart', description: 'A replay camera that rides along behind the player.' },
  4: { label: 'Opening shot, fixed', description: 'A shot of the opening flyover: stays put and pans from one point to another.' },
  5: { label: 'Opening shot, moving', description: 'A shot of the opening flyover: pans between two points and moves along its route if it has one.' },
  6: { label: 'Opening shot on a route', description: 'A shot of the opening flyover that travels along its route while it pans.' },
  7: { label: 'Mini game (unused)', description: 'Not used by the game.' },
  8: { label: 'Mission success (unused)', description: 'Not used by the game.' },
  9: { label: 'Unknown (unused)', description: 'Not used by the game.' },
};

/** The role a camera plays, for the Details header. */
export function getCameraRole(type: number): { label: string; description: string } {
  return CAMERA_ROLES[type] ?? { label: `Camera type ${type}`, description: 'A camera type this editor does not know.' };
}

/** Dropdown entries for the role picker, grouped by when the game plays them. */
export const CAMERA_TYPE_OPTIONS: CameraTypeOption[] = CAMERA_TYPES.map((info) => ({
  value: info.id,
  label: getCameraRole(info.id).label,
  description: getCameraRole(info.id).description,
  usage: info.usage,
}));

export const CAMERA_USAGE_GROUP_LABELS: Record<CameraTypeInfo['usage'], string> = {
  opening: 'Opening flyover',
  replay: 'Replays',
  goal: 'Finish line',
  unused: 'Not used by the game',
};

/** Plain-language hint for each inspector field. */
export const CAMERA_FIELD_HINTS = {
  type: 'What the game does with this camera. Opening pans play before the race; the others follow the player during replays.',
  nextCamera: 'The camera that takes over when this shot ends. "None" ends the pan.',
  route: 'The path the camera slides along while the shot runs. Only route cameras use one.',
  duration: 'How long this shot lasts. The game counts in frames at 60 per second.',
  shake: 'Camera shake byte. Its exact effect is unknown; Nintendo tracks use 0.',
  startFlag: 'Flag with unknown behavior. The first opening camera is set separately in the sequence.',
  movieFlag: 'Flag with unknown behavior. Generated intro cameras use 0.',
  position: 'Where the camera itself sits, in track units.',
  rotation: 'Stored camera rotation, normally 0 on all axes. Opening shots aim using the look-at points.',
  zoomStart: 'Field of view in degrees when the shot starts. Smaller is more zoomed in.',
  zoomEnd: 'Field of view in degrees the shot zooms towards.',
  zoomSpeed: 'How fast the zoom changes, in degrees per 100 frames. 0 keeps the starting zoom.',
  viewStart: 'The point the shot looks at when it begins.',
  viewEnd: 'The point the shot pans towards. Set it equal to the start for a still shot.',
  viewSpeed: 'How fast the look-at point slides from start to end, in track units per 100 frames. The camera aims at this moving point; this is not an angular rotation speed.',
  moveSpeed: 'How fast the camera travels along its route, in track units per 100 frames. Route points can override it.',
} as const;
