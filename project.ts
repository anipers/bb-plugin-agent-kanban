/** A Board route can have no project of its own. Never carry a choice across windows. */
export function projectFor(
  projects: readonly { id: string }[],
  ...candidates: (string | null)[]
): string | null {
  return candidates.find(id => id && projects.some(p => p.id === id)) ?? projects[0]?.id ?? null;
}

const key = "agent-kanban:project";

export function projectSelection() {
  let selected: string | null = null;
  try {
    selected = window.sessionStorage.getItem(key);
  } catch {
    // When storage is unavailable, the selection still lasts for this window's lifetime.
  }
  const listeners = new Set<() => void>();
  return {
    read: () => selected,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    pick(id: string | null) {
      if (!id || id === selected) return;
      selected = id;
      try {
        window.sessionStorage.setItem(key, id);
      } catch {
        // Keep the in-memory selection.
      }
      for (const listener of listeners) listener();
    },
  };
}
