/**
 * Which extension filters can run right now — kept apart from the manager
 * so the filter catalogue (which every worker loads too) can ask without
 * bringing the whole extension system with it.
 */
const ready = new Set<string>();

const keyOf = (extension: string, filter: string) => `${extension}/${filter}`;

/** The manager's: the filters of every extension that is up. */
export const setAvailableFilters = (filters: { extension: string; filter: string }[]) => {
  ready.clear();
  for (const f of filters) ready.add(keyOf(f.extension, f.filter));
};

/** Is this filter's extension installed, switched on and running? */
export const filterAvailable = (extension: string, filter: string): boolean => ready.has(keyOf(extension, filter));
