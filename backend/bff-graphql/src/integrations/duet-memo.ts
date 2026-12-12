export function memoOf<T>(ms: number, load: () => Promise<T>, now: () => number = Date.now): () => Promise<T> {
  let slot: { at: number; value: Promise<T> } | null = null;
  return () => {
    if (slot && now() - slot.at <= ms) return slot.value;
    const value = load();
    const next = { at: now(), value };
    slot = next;
    value.catch(() => {
      if (slot === next) slot = null;
    });
    return value;
  };
}
