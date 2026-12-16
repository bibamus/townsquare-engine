/**
 * Normalises a character ID so legacy variants (`village_elder`, `Village Elder`)
 * match the official format (`villageelder`).
 */
export function normalizeId(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9]/g, '');
}
