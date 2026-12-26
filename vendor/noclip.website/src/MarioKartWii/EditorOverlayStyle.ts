// Editor overlay look (local addition for the MKW track editor): which marker shape, size and
// colour each kind of KMP point gets, and how each kind of route line is drawn. Pure data, no
// renderer imports, so the viewport and its tests can share it.

export type OverlayRgba = readonly [number, number, number, number];

export type OverlayMarkerShape =
    | 'diamond'
    | 'square'
    | 'squareHollow'
    | 'diamondHollow'
    | 'triangle'
    | 'chevron'
    | 'dot'
    | 'crosshair'
    | 'camera'
    | 'cube'
    | 'flag';

export type EditorMarkerKind =
    | 'start'
    | 'enemy'
    | 'item'
    | 'checkpoint'
    | 'respawn'
    | 'objectRoute'
    | 'cameraRoute'
    | 'area'
    | 'cannon'
    | 'battleFinish'
    | 'camera'
    | 'object'
    | 'node'
    | 'insertPreview'
    | 'linkHandle'
    | 'drawHandle';

export interface EditorMarkerStyle {
    shape: OverlayMarkerShape;
    /** Half extent in CSS pixels. */
    size: number;
    color: OverlayRgba;
    /** The shape points along the point's facing. */
    directional: boolean;
}

export const editorMarkerStyles: Readonly<Record<EditorMarkerKind, EditorMarkerStyle>> = {
    start: { shape: 'triangle', size: 7, color: [0.36, 0.86, 0.46, 1], directional: true },
    enemy: { shape: 'diamond', size: 4.5, color: [0.96, 0.36, 0.32, 1], directional: false },
    item: { shape: 'square', size: 4, color: [0.24, 0.82, 0.78, 1], directional: false },
    checkpoint: { shape: 'squareHollow', size: 5, color: [0.38, 0.62, 1.0, 1], directional: false },
    respawn: { shape: 'chevron', size: 6.5, color: [1.0, 0.72, 0.26, 1], directional: true },
    objectRoute: { shape: 'dot', size: 3.5, color: [0.72, 0.5, 1.0, 1], directional: false },
    cameraRoute: { shape: 'dot', size: 3.5, color: [1.0, 0.52, 0.8, 1], directional: false },
    area: { shape: 'diamondHollow', size: 6.5, color: [0.74, 0.68, 1.0, 1], directional: false },
    cannon: { shape: 'crosshair', size: 7, color: [1.0, 0.86, 0.32, 1], directional: false },
    battleFinish: { shape: 'flag', size: 7, color: [0.5, 0.82, 1.0, 1], directional: false },
    camera: { shape: 'camera', size: 7.5, color: [1.0, 0.6, 0.88, 1], directional: true },
    object: { shape: 'cube', size: 7, color: [0.8, 0.82, 0.86, 1], directional: false },
    node: { shape: 'dot', size: 4.5, color: [0.92, 0.94, 0.98, 1], directional: false },
    insertPreview: { shape: 'diamondHollow', size: 6, color: [1.0, 0.9, 0.35, 1], directional: false },
    linkHandle: { shape: 'squareHollow', size: 8, color: [0.92, 0.94, 0.98, 1], directional: false },
    drawHandle: { shape: 'dot', size: 4.5, color: [1.0, 0.86, 0.2, 1], directional: false },
};

/** The kind a point gets when the overlay data does not name one. */
export function markerKindForSection(section: string): EditorMarkerKind {
    switch (section) {
    case 'KTPT': return 'start';
    case 'ENPT': return 'enemy';
    case 'ITPT': return 'item';
    case 'CKPT': return 'checkpoint';
    case 'JGPT': return 'respawn';
    case 'POTI': return 'objectRoute';
    case 'AREA': return 'area';
    case 'CNPT': return 'cannon';
    case 'MSPT': return 'battleFinish';
    case 'CAME': return 'camera';
    case 'GOBJ': return 'object';
    case 'ROUTE_INSERT_PREVIEW': return 'insertPreview';
    case 'PATH_LINK_HANDLE': return 'linkHandle';
    case 'CHECKPOINT_DRAW': return 'drawHandle';
    default: return 'node';
    }
}

export type EditorLineKind = 'enemy' | 'item' | 'checkpoint' | 'objectRoute' | 'cameraRoute' | 'link' | 'guide' | 'draw';

export interface EditorLineStyle {
    color: OverlayRgba;
    /** CSS pixels. */
    width: number;
    arrow: boolean;
    /** Dash length in CSS pixels; 0 draws solid. */
    dash: number;
}

export const editorLineStyles: Readonly<Record<EditorLineKind, EditorLineStyle>> = {
    enemy: { color: [0.96, 0.36, 0.32, 0.85], width: 1.75, arrow: true, dash: 0 },
    item: { color: [0.24, 0.82, 0.78, 0.85], width: 1.75, arrow: true, dash: 0 },
    checkpoint: { color: [0.38, 0.62, 1.0, 0.32], width: 1, arrow: true, dash: 0 },
    objectRoute: { color: [0.72, 0.5, 1.0, 0.8], width: 1.5, arrow: true, dash: 0 },
    cameraRoute: { color: [1.0, 0.52, 0.8, 0.75], width: 1.5, arrow: true, dash: 6 },
    link: { color: [0.92, 0.94, 0.98, 0.5], width: 1.25, arrow: true, dash: 5 },
    guide: { color: [0.92, 0.94, 0.98, 0.45], width: 1, arrow: false, dash: 0 },
    draw: { color: [1.0, 0.86, 0.2, 0.95], width: 2, arrow: false, dash: 0 },
};

export function lineKindForSection(section: string): EditorLineKind {
    switch (section) {
    case 'ENPT': return 'enemy';
    case 'ITPT': return 'item';
    case 'CKPT': return 'checkpoint';
    case 'POTI': return 'objectRoute';
    case 'PATH_LINK_DRAG': return 'link';
    case 'CHECKPOINT_DRAW': return 'draw';
    default: return 'guide';
    }
}

/** Unreal-style selection orange, for markers, outlines and gates. */
export const editorSelectionColor: OverlayRgba = [1.0, 0.6, 0.1, 1];
export const editorInvalidColor: OverlayRgba = [1.0, 0.26, 0.26, 1];
/** Bullet Bill "can't stop here" item points. */
export const editorWarningColor: OverlayRgba = [1.0, 0.34, 0.34, 1];

/** Hover is a subtle brighten towards white. */
export function brightenOverlayColor(color: OverlayRgba, amount = 0.38): OverlayRgba {
    return [
        color[0] + (1 - color[0]) * amount,
        color[1] + (1 - color[1]) * amount,
        color[2] + (1 - color[2]) * amount,
        Math.min(1, color[3] + 0.1),
    ];
}

/** Markers shrink a little with distance so a far cluster does not turn into a blob. */
export function markerDistanceScale(sceneDistance: number): number {
    if (!(sceneDistance > 0))
        return 1;
    return Math.min(1, Math.max(0.62, 900 / sceneDistance));
}
