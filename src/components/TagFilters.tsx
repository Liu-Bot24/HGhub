import { useEffect, useMemo, useRef, useState } from "react";
import { Sheet } from "./ui";
import { isMobile } from "../environment";
import { IChevronDown } from "../icons";
import { normalizeTagList, type TagFilter, type TagGroup } from "../plugins/filterPersistence";

type Mode = "include" | "exclude";

export default function TagFilters({
  value,
  groups,
  onChange,
}: {
  value: TagFilter;
  groups: readonly TagGroup[];
  onChange: (value: TagFilter) => void;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!mode) return;
    const frame = requestAnimationFrame(() => {
      const target = isMobile ? dialog.current : dialog.current?.querySelector<HTMLInputElement>("input[type=search]");
      target?.focus({preventScroll:true});
    });
    return () => { cancelAnimationFrame(frame); opener.current?.focus(); };
  }, [mode]);

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLocaleLowerCase();

  const filteredGroups = useMemo(() => {
    return groups.map(group => ({
      name: group.name,
      tags: group.tags.filter(tag =>
        !normalizedQuery
        || tag.toLocaleLowerCase().includes(normalizedQuery)
        || group.name.toLocaleLowerCase().includes(normalizedQuery),
      ),
    })).filter(group => group.tags.length > 0);
  }, [groups, normalizedQuery]);

  const knownKeys = useMemo(() => {
    const set = new Set<string>();
    for (const group of groups) {
      for (const tag of group.tags) set.add(tag.toLocaleLowerCase());
    }
    return set;
  }, [groups]);

  const draftKeys = useMemo(() => new Set(draft.map(t => t.toLocaleLowerCase())), [draft]);
  const unknownDraft = useMemo(() => draft.filter(tag => !knownKeys.has(tag.toLocaleLowerCase())), [draft, knownKeys]);
  const canAddCustom = !!trimmedQuery && !draftKeys.has(normalizedQuery);

  const toggle = (tag: string) => {
    const key = tag.toLocaleLowerCase();
    setDraft(prev => prev.some(item => item.toLocaleLowerCase() === key)
      ? prev.filter(item => item.toLocaleLowerCase() !== key)
      : normalizeTagList([...prev, tag]));
  };

  const addCustom = () => {
    if (!trimmedQuery) return;
    setDraft(prev => normalizeTagList([...prev, trimmedQuery]));
    setQuery("");
  };

  const apply = () => {
    if (!mode) return;
    onChange({ ...value, [mode]: normalizeTagList(draft) });
    setMode(null);
  };

  const activeCount = value.include.length + value.exclude.length;

  return <div className="tag-filter-controls">
    {(["include", "exclude"] as const).map(key => (
      <button
        key={key}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={mode === key}
        onClick={event => {
          opener.current = event.currentTarget;
          setDraft([...value[key]]);
          setQuery("");
          setMode(key);
        }}
        className={`tag-filter-btn ${value[key].length ? (key === "exclude" ? "is-exclude-active" : "is-include-active") : ""}`}
      >
        <span>{key === "include" ? "筛选" : "排除"}{value[key].length ? ` (${value[key].length})` : ""}</span>
        <IChevronDown size={14} aria-hidden="true" className="shrink-0" />
      </button>
    ))}
    {activeCount > 0 && (
      <button
        type="button"
        onClick={() => onChange({ include: [], exclude: [] })}
        className="tag-filter-clear"
      >
        重置
      </button>
    )}
    <Sheet open={mode !== null} onClose={() => setMode(null)} z="z-[55]">
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tag-filter-title"
        className="mx-auto max-w-[920px] flex flex-col max-h-[78dvh] text-on"
        onKeyDown={event => {
          if (event.key === "Escape") { event.stopPropagation(); setMode(null); }
          if (event.key !== "Tab") return;
          const nodes = Array.from(dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)") ?? []);
          const first = nodes[0], last = nodes[nodes.length-1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }}
      >
        <div className="px-5 pt-2 pb-3 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <h2 id="tag-filter-title" className="text-[16px] font-bold">
              {mode === "exclude" ? "排除标签" : "筛选标签"}
              <span className="ml-2 text-xs text-mut font-normal">已选 {draft.length} 项 · 自动记忆</span>
            </h2>
            <button type="button" onClick={() => setMode(null)} className="tag-drawer-cancel">取消</button>
          </div>
          <p className="text-xs text-mut mt-1">
            {mode === "exclude"
              ? "命中任一所选标签即隐藏，排除优先于筛选；选择将持久保存。"
              : "包含任一所选标签即可显示，不选则显示全部；选择将持久保存。"}
          </p>
          <div className="mt-3 flex gap-2">
            <input
              type="search"
              aria-label="搜索或输入标签"
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && canAddCustom) {
                  event.preventDefault();
                  addCustom();
                }
              }}
              placeholder="搜索标签或分组，也可以输入自定义标签回车添加"
              className="flex-1 min-w-0 h-9 px-3 bg-s3 rounded-(--r-ctl) text-sm outline-none focus:ring-2 focus:ring-primary"
            />
            {canAddCustom && (
              <button
                type="button"
                onClick={addCustom}
                className="tag-drawer-add"
              >
                添加「{trimmedQuery}」
              </button>
            )}
          </div>
        </div>
        <div className="scroll-y px-5 pb-4 min-h-24 flex-1 space-y-4">
          {unknownDraft.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold text-mut mb-2">已选自定义标签</h3>
              <div className="flex flex-wrap gap-2">
                {unknownDraft.map(tag => (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed
                    onClick={() => toggle(tag)}
                    className={`tag-drawer-chip ${mode === "exclude" ? "is-exclude-on" : "is-include-on"}`}
                  >
                    {tag} ×
                  </button>
                ))}
              </div>
            </section>
          )}
          {filteredGroups.map(group => (
            <section key={group.name}>
              <h3 className="text-xs font-semibold text-mut mb-2">{group.name}</h3>
              <div className="flex flex-wrap gap-1.5">
                {group.tags.map(tag => {
                  const selected = draftKeys.has(tag.toLocaleLowerCase());
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggle(tag)}
                      className={`tag-drawer-chip ${selected ? (mode === "exclude" ? "is-exclude-on" : "is-include-on") : ""}`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          {!filteredGroups.length && !unknownDraft.length && (
            <p className="text-xs text-mut py-4">
              {trimmedQuery ? "没有匹配的已有标签，可点右侧按钮添加为自定义标签。" : "当前暂无标签，可在上方直接输入标签名添加。"}
            </p>
          )}
        </div>
        <div className="px-5 py-3 border-t border-(--surface-border) flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            disabled={!draft.length}
            onClick={() => setDraft([])}
            className="tag-drawer-clear"
          >
            清空当前{mode === "exclude" ? "排除" : "筛选"}
          </button>
          <button
            type="button"
            onClick={apply}
            className="tag-drawer-apply"
          >
            应用 ({draft.length})
          </button>
        </div>
      </div>
    </Sheet>
  </div>;
}
