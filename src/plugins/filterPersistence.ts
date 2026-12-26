import type { Filter, MediaItem } from "./protocol";

export interface TagFilter {
  include: string[];
  exclude: string[];
}

export interface CategoryFilterState {
  values: Record<string, string[]>;
  sort: string;
}

export interface TagGroup {
  name: string;
  tags: string[];
}

export const CATEGORY_FILTERS_KEY = "hpp.categoryFilters.v1";
export const TAG_FILTERS_KEY = "hpp.tagFilters.v1";
const MAX_ENTRIES = 200;

export const EMPTY_TAG_FILTER: TagFilter = { include: [], exclude: [] };

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function getStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try { return typeof localStorage !== "undefined" ? localStorage : null; }
  catch { return null; }
}

function readMap<T>(key: string, storage?: StorageLike): Record<string, T> {
  const store = getStorage(storage);
  if (!store) return {};
  try {
    const raw = JSON.parse(store.getItem(key) || "null");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, T> : {};
  } catch {
    return {};
  }
}

function writeMap<T>(key: string, map: Record<string, T>, storage?: StorageLike) {
  const store = getStorage(storage);
  if (!store) return;
  const entries = Object.entries(map);
  const trimmed = entries.length > MAX_ENTRIES ? Object.fromEntries(entries.slice(entries.length - MAX_ENTRIES)) : map;
  try { store.setItem(key, JSON.stringify(trimmed)); }
  catch { /* Keep browsing usable when storage quota is unavailable. */ }
}

export function normalizeTagList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    const key = trimmed.toLocaleLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function normalizeTagFilter(raw: unknown): TagFilter {
  if (!raw || typeof raw !== "object") return { include: [], exclude: [] };
  const candidate = raw as { include?: unknown; exclude?: unknown };
  return {
    include: normalizeTagList(candidate.include),
    exclude: normalizeTagList(candidate.exclude),
  };
}

/** Compare complete tag names case-insensitively; exclusion takes priority over inclusion. */
export function matchesTags(tags: readonly string[] | undefined, filter: TagFilter): boolean {
  if (!filter.include.length && !filter.exclude.length) return true;
  const names = new Set((tags ?? []).map(tag => tag.trim().toLocaleLowerCase()).filter(Boolean));
  if (filter.exclude.some(tag => names.has(tag.trim().toLocaleLowerCase()))) return false;
  if (!filter.include.length) return true;
  return filter.include.some(tag => names.has(tag.trim().toLocaleLowerCase()));
}

export function loadTagFilter(pluginId: string, storage?: StorageLike): TagFilter {
  if (!pluginId) return { include: [], exclude: [] };
  const map = readMap<unknown>(TAG_FILTERS_KEY, storage);
  return normalizeTagFilter(map[pluginId]);
}

export function saveTagFilter(pluginId: string, filter: TagFilter, storage?: StorageLike): TagFilter {
  const normalized = normalizeTagFilter(filter);
  if (!pluginId) return normalized;
  const map = readMap<TagFilter>(TAG_FILTERS_KEY, storage);
  if (!normalized.include.length && !normalized.exclude.length) delete map[pluginId];
  else map[pluginId] = normalized;
  writeMap(TAG_FILTERS_KEY, map, storage);
  return normalized;
}

function categoryKey(pluginId: string, categoryId: string) {
  return `${pluginId}::${categoryId}`;
}

export function normalizeFilterValues(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    const ids = [...new Set(value.filter((v): v is string => typeof v === "string" && !!v))];
    if (ids.length) result[key] = ids;
  }
  return result;
}

export function loadCategoryFilters(pluginId: string, categoryId: string, storage?: StorageLike): CategoryFilterState {
  if (!pluginId || !categoryId) return { values: {}, sort: "" };
  const map = readMap<{ values?: unknown; sort?: unknown }>(CATEGORY_FILTERS_KEY, storage);
  const saved = map[categoryKey(pluginId, categoryId)];
  return {
    values: normalizeFilterValues(saved?.values),
    sort: typeof saved?.sort === "string" ? saved.sort : "",
  };
}

export function saveCategoryFilters(
  pluginId: string,
  categoryId: string,
  state: CategoryFilterState,
  storage?: StorageLike,
) {
  if (!pluginId || !categoryId) return;
  const values = normalizeFilterValues(state.values);
  const sort = state.sort || "";
  const map = readMap<CategoryFilterState>(CATEGORY_FILTERS_KEY, storage);
  const key = categoryKey(pluginId, categoryId);
  if (!Object.keys(values).length && !sort) delete map[key];
  else map[key] = { values, sort };
  writeMap(CATEGORY_FILTERS_KEY, map, storage);
}

/** Build tag groups from plugin filters, loaded items, and persisted selections (deduplicated). */
export function collectTagGroups(
  items: readonly MediaItem[],
  filters: readonly Filter[],
  active: TagFilter,
  includePluginFilters = true,
): TagGroup[] {
  const seen = new Set<string>();
  const groups: TagGroup[] = [];

  if (includePluginFilters) {
    for (const filter of filters) {
      const tags: string[] = [];
      for (const option of filter.options) {
        const label = option.label.trim();
        const key = label.toLocaleLowerCase();
        if (!label || seen.has(key)) continue;
        seen.add(key);
        tags.push(label);
      }
      if (tags.length) groups.push({ name: filter.label, tags });
    }
  }

  const counts = new Map<string, { label: string; count: number }>();
  for (const item of items) {
    for (const raw of item.tags ?? []) {
      const label = raw.trim();
      const key = label.toLocaleLowerCase();
      if (!label || seen.has(key)) continue;
      const prev = counts.get(key);
      if (prev) prev.count += 1;
      else counts.set(key, { label, count: 1 });
    }
  }
  const itemTags = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map(entry => entry.label);
  if (itemTags.length) {
    for (const tag of itemTags) seen.add(tag.toLocaleLowerCase());
    groups.push({ name: groups.length ? "当前列表更多标签" : "当前列表标签", tags: itemTags });
  }

  const persistedOnly: string[] = [];
  for (const tag of [...active.include, ...active.exclude]) {
    const key = tag.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    persistedOnly.push(tag);
  }
  if (persistedOnly.length) {
    groups.push({ name: "已保存标签", tags: persistedOnly });
  }
  return groups;
}
