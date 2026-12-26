const GENERIC_MESH_NAME = /^(material|polygon|poly|shape|mesh|plane|cube|circle|cylinder|sphere|object|lambert|blinn|phong|default|mat|node|merged node)\s*\d*$/i;

/** "Concrete_Road-diffuse-Material" -> "Concrete Road", "lightmap.003Mesh" -> "Lightmap 3". Null when generic. */
export function tidyMeshName(raw: string): string | null {
  let name = raw.trim();
  name = name.replace(/___.*$/, '');
  name = name.replace(/\.(png|tga|bmp|jpe?g|tex0)$/i, '');
  name = name.replace(/[-_ ]?diffuse[-_ ]?material$/i, '').replace(/[-_ ]material$/i, '');
  name = name.replace(/Mesh$/, '');
  name = name.replace(/^\$/, '');
  name = name.replace(/\.(\d+)$/, (_, digits: string) => ` ${Number(digits)}`);
  name = name.replace(/_+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim();
  if (!name || GENERIC_MESH_NAME.test(name)) return null;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function assetLabel(raw: string): string | null {
  if (/^(?:[a-f\d]{8,}$|(?:.*__)?tex\d+_\d+x\d+_|imgonline-|screenshot[ _]\d)|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(raw)) return null;
  return tidyMeshName(raw);
}

export function materialLabel(name: string, textures: readonly string[], index: number): string {
  const suffix = name.match(/ Copy(?: \d+)?$/)?.[0] ?? '';
  const base = name.slice(0, name.length - suffix.length).replace(/^mat_/i, '').replace(/_tx$/i, '');
  const label = assetLabel(base) ?? textures.map(assetLabel).find(Boolean) ?? `Material ${index + 1}`;
  return label + suffix;
}

export function uniqueAssetLabel(base: string, used: Set<string>): string {
  let label = base;
  for (let n = 2; used.has(label); n++) label = `${base} (${n})`;
  used.add(label);
  return label;
}

export function textureOptions(names: readonly string[], current?: string) {
  const used = new Set<string>();
  const values = current !== undefined && !names.includes(current) ? [...names, current] : names;
  return values.map((value, index) => {
    const base = value ? assetLabel(value) ?? `Texture ${index + 1}` : 'None';
    return { value, label: uniqueAssetLabel(base, used) };
  });
}
