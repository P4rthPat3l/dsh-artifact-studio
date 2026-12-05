/** The node types the engine's JSX writer turns into a plain frame. */
const LINKED_TYPES = ['INSTANCE', 'COMPONENT_SET'] as const;

/**
 * Whether a saved design holds a layer a canvas save would detach.
 * @param types the design summary's node-type counts.
 * @returns whether Edit must stay off.
 */
export function hasLinkedLayers(types: Readonly<Record<string, number>> | undefined): boolean {
  if (types === undefined) return false;
  return LINKED_TYPES.some((type) => (types[type] ?? 0) > 0);
}
