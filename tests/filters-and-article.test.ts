import assert from "node:assert/strict";
import {
  collectTagGroups,
  loadCategoryFilters,
  loadTagFilter,
  matchesTags,
  saveCategoryFilters,
  saveTagFilter,
} from "../src/plugins/filterPersistence.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
  };
}

// 1. matchesTags: exclusion always wins over inclusion, case-insensitive and trimmed.
assert.equal(matchesTags(["悬疑", "短剧"], { include: [], exclude: [] }), true);
assert.equal(matchesTags(["悬疑", "短剧"], { include: ["短剧"], exclude: [] }), true);
assert.equal(matchesTags(["悬疑", "短剧"], { include: ["喜剧"], exclude: [] }), false);
assert.equal(matchesTags(["AI换脸", "短剧"], { include: ["短剧"], exclude: ["ai换脸"] }), false);
assert.equal(matchesTags(["  古装  "], { include: ["古装"], exclude: ["恐怖"] }), true);
assert.equal(matchesTags(undefined, { include: ["古装"], exclude: [] }), false);
assert.equal(matchesTags(undefined, { include: [], exclude: ["恐怖"] }), true);

// 2. Persistent tag include/exclude filters per plugin.
const storage = memoryStorage();
assert.deepEqual(loadTagFilter("source.a", storage), { include: [], exclude: [] });
saveTagFilter("source.a", { include: [" 悬疑 ", "悬疑", "古装"], exclude: ["恐怖", "  "] }, storage);
assert.deepEqual(loadTagFilter("source.a", storage), { include: ["悬疑", "古装"], exclude: ["恐怖"] });
assert.deepEqual(loadTagFilter("source.b", storage), { include: [], exclude: [] });

// Clearing removes persisted entry cleanly.
saveTagFilter("source.a", { include: [], exclude: [] }, storage);
assert.deepEqual(loadTagFilter("source.a", storage), { include: [], exclude: [] });

// 3. Persistent category filters and sort per (pluginId, categoryId).
saveCategoryFilters("source.a", "cat-1", { values: { year: ["2026"], region: ["jp", "jp"] }, sort: "hot" }, storage);
assert.deepEqual(loadCategoryFilters("source.a", "cat-1", storage), {
  values: { year: ["2026"], region: ["jp"] },
  sort: "hot",
});
assert.deepEqual(loadCategoryFilters("source.a", "cat-2", storage), { values: {}, sort: "" });

// 4. collectTagGroups merges plugin filters first, then extra item tags, then persisted custom tags.
const groups = collectTagGroups(
  [{ id: "1", title: "A", tags: ["悬疑", "热播"] }, { id: "2", title: "B", tags: ["悬疑"] }],
  [{ id: "genre", label: "题材", options: [{ id: "g1", label: "科幻" }, { id: "g2", label: "悬疑" }] }],
  { include: ["自定义包含"], exclude: ["自定义排除"] },
);
assert.equal(groups[0].name, "题材");
assert.deepEqual(groups[0].tags, ["科幻", "悬疑"]);
assert.equal(groups[1].name, "当前列表更多标签");
assert.deepEqual(groups[1].tags, ["热播"]);
assert.equal(groups[2].name, "已保存标签");
assert.deepEqual(groups[2].tags, ["自定义包含", "自定义排除"]);

console.log("filters-and-article unit tests passed");
