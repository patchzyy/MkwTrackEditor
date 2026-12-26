/** `grass.png` becomes `grass`, and `grass_2` if `grass` is taken. */
export function uniqueTextureName(fileName: string, taken: readonly string[]): string {
  const base = (fileName.replace(/\.[^.]+$/, '') || 'texture').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 28);
  const names = new Set(taken);
  if (!names.has(base)) return base;
  for (let suffix = 2; suffix < 1000; suffix++) if (!names.has(`${base}_${suffix}`)) return `${base}_${suffix}`;
  return `${base}_${Date.now().toString(36)}`;
}
