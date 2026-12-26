import { useEffect, useRef, useState } from "react";
import { registerBackHandler } from "../back";
import { IChevronDown, IChevronUp, IClose, IGrid, IRefresh, Logo } from "../icons";
import SourceTagFilter from "./SourceTagFilter";
import { useHost } from "./HostContext";
import { pluginError, type InstalledPlugin } from "./client";
import type { Category, MediaItem, Page, PluginFailure, Section } from "./protocol";
import { usePluginRequests } from "./usePluginRequests";
import PluginMediaDetail from "./PluginMediaDetail";
import { Notice, type OpenMedia } from "./BrowsePages";
import { useStore } from "../store";
import { useAssetUrls } from './MediaCards';
import { readMetadata } from './metadataCache';

type QueueItem = { plugin: InstalledPlugin; item: MediaItem };
type HomeFailure = { message: string; transient: boolean };
const retryDelays = [1500, 4000];
type SourcePage = { method: string; args: Record<string, unknown>; cursor?: string; done: boolean; seen: Set<string> };
const shuffle = <T,>(items: T[]) => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [result[i], result[j]] = [result[j], result[i]]; }
  return result;
};

export const playbackSources = (sources: InstalledPlugin[]) => sources.filter(p => p.methods.includes("media.resolvePlayback") && ["feed.list", "home.getSections", "catalog.list"].some(m => p.methods.includes(m)));

export default function ImmersiveHome(props: { open: OpenMedia; manage: () => void; settings: () => void; active?: boolean }) {
  const { prefs, sources, ready, error, reload, reloading } = useHost();
  const [started, setStarted] = useState(false);
  const active = props.active !== false;
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  useEffect(() => { setStarted(false); }, [prefs.homeAutoPlay]);
  const available = playbackSources(sources);
  const hasSelection = prefs.homeMode === "all" ? available.length > 0 : available.some(p => prefs.homeIds.includes(p.meta.id));
  if (!active && !visited) return null;
  if (!prefs.homeAutoPlay && !started) return <div className="legacy-home bg-black flex flex-col items-center justify-center gap-4 text-white/60 text-xs"><Logo size={42}/>{!ready ? <p>正在加载…</p> : <>{error && <><p role="alert" className="max-w-[80vw] text-center">{error}</p><button className="rounded-full px-5 py-2 bg-white/10" disabled={reloading} onClick={() => void reload()}>{reloading ? "正在重试…" : "重试读取片源"}</button></>}{hasSelection && <button className="rounded-full px-5 py-2 bg-white/10" onClick={() => setStarted(true)}>开始首页播放</button>}<button onClick={available.length ? props.settings : props.manage}>{available.length ? "选择片源" : "添加片源"}</button></>}</div>;
  return <HomePlayback {...props}/>;
}

function HomePlayback({ open, manage, settings, active = true }: { open: OpenMedia; manage: () => void; settings: () => void; active?: boolean }) {
  const host = useHost(), request = usePluginRequests(), app = useStore();
  const available = playbackSources(host.sources);
  const chosen = host.prefs.homeMode === "all" ? available : host.prefs.homeIds.flatMap(id => available.find(p => p.meta.id === id) || []).slice(0, host.prefs.homeMode === "single" ? 1 : undefined);
  // Content identity for (re)loading: which sources at which version/endpoint.
  const signature = chosen.map(p => `${p.meta.id}@${p.meta.version}:${p.endpoint?.id ?? ""}`).join("|");
  // Worker revision is independent of version: same-version reinstall / re-init
  // must drop stale pagination even when signature is unchanged.
  const revisions = chosen.map(p => `${p.meta.id}:${p.revision}`).join("|");
  const [queue, setQueue] = useState<QueueItem[]>([]), [index, setIndex] = useState(0), [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, HomeFailure>>({});
  const retries = useRef(0);
  const wasActive = useRef(active);
  const pages = useRef(new Map<string, SourcePage>()), generation = useRef(0), loading = useRef(false), ids = useRef(new Set<string>());
  const [more, setMore] = useState(false);
  const load = async (advance = false, retry?: "manual" | "network") => {
    if (loading.current) return;
    loading.current = true; setBusy(true);
    const epoch = generation.current;
    let appended = false;
    await Promise.all(shuffle(chosen).map(async plugin => {
      const id = plugin.meta.id;
      if (retry && (!errors[id] || (retry === "network" && !errors[id].transient))) return;
      let state = pages.current.get(id);
      if (state?.done) return [];
      try {
        if (!state) {
          const method = plugin.methods.includes("feed.list") ? "feed.list" : plugin.methods.includes("home.getSections") ? "home.getSections" : "catalog.list";
          const args: Record<string, unknown> = {};
          if (method === "catalog.list") {
            const categories = await request<Category[]>("call", { id, method: "catalog.getCategories", args: {} });
            const category = shuffle(categories)[0];
            args.categoryId = category?.children?.[0]?.id || category?.id;
            if (!args.categoryId) { if (epoch === generation.current) pages.current.set(id, { method, args, done: true, seen: new Set() }); return []; }
          }
          state = { method, args, done: false, seen: new Set() };
        }
        if (epoch !== generation.current) return [];
        const result = await request<Page<MediaItem> | Page<Section>>("call", { id, method: state.method, args: { ...state.args, cursor: state.cursor, limit: 20 } });
        if (epoch !== generation.current) return [];
        if (state.cursor) state.seen.add(state.cursor);
        state.done = !result.next || state.seen.has(result.next);
        state.cursor = result.next || undefined;
        pages.current.set(id, state);
        setErrors(old => { const next = { ...old }; delete next[id]; return next; });
        const items = state.method === "home.getSections" ? (result as Page<Section>).items.flatMap(s => s.items) : (result as Page<MediaItem>).items;
        const added = shuffle(items).filter(item => {
          const key = JSON.stringify([id, item.id]);
          if (ids.current.has(key)) return false;
          ids.current.add(key); return true;
        }).map(item => ({ plugin, item }));
        if (added.length) {
          setQueue(old => [...old, ...added]);
          if (advance && !appended) setIndex(queue.length);
          appended = true;
        }
      } catch (e) {
        const failure = e as Partial<PluginFailure> | null;
        if (epoch !== generation.current || failure?.code === "CANCELLED") return;
        const transient = (failure?.code === "NETWORK" || failure?.code === "TIMEOUT")
          && failure.retryable !== false && !failure.retryAfterSec;
        const message = `${plugin.meta.name}：${pluginError(e)}`;
        setErrors(old => ({ ...old, [id]: { message, transient } }));
        return [];
      }
    }));
    if (epoch !== generation.current) return;
    setMore(chosen.some(p => !pages.current.get(p.meta.id)?.done));
    loading.current = false; setBusy(false);
  };
  // Reset pagination only when the selected sources or their revisions change.
  useEffect(() => {
    if (!host.ready) return;
    generation.current++; request.cancelAll(); pages.current.clear(); ids.current.clear(); loading.current = false;
    retries.current = 0;
    setQueue([]); setIndex(0); setErrors({}); setMore(false); void load();
    return () => { generation.current++; request.cancelAll(); };
  }, [signature, revisions, host.ready]);
  const next = () => { if (!active) return; if (index + 1 < queue.length) setIndex(index + 1); else if (more && !busy) void load(true); };
  const previous = () => { if (active) setIndex(Math.max(0, index - 1)); };
  const current = queue[index];
  const failures = Object.entries(errors);
  const networkFailure = failures.some(([, failure]) => failure.transient);
  // A failed first request has no next-page cursor. Recover it independently
  // of pagination, without restarting a healthy source or replaying auth calls.
  useEffect(() => {
    const returning = active && !wasActive.current;
    wasActive.current = active;
    if (!active || busy || !host.ready || !networkFailure) return;
    const recover = () => {
      if (!document.hidden && navigator.onLine && !loading.current) void load(false, "network");
    };
    if (returning) recover();
    const delay = retryDelays[retries.current];
    const timer = !current && delay !== undefined && !returning ? window.setTimeout(() => {
      if (document.hidden || !navigator.onLine || loading.current) return;
      retries.current++;
      recover();
    }, delay) : undefined;
    window.addEventListener("online", recover);
    document.addEventListener("visibilitychange", recover);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", recover);
      document.removeEventListener("visibilitychange", recover);
    };
  }, [active, busy, host.ready, networkFailure, errors, current, signature, revisions]);
  const before = queue[index - 1], after = queue[index + 1];
  const beforePoster = useAssetUrls(before?.plugin.meta.id || '', before?.item.cover ? [before.item.cover] : [])[0];
  const afterPoster = useAssetUrls(after?.plugin.meta.id || '', after?.item.cover ? [after.item.cover] : [])[0];
  useEffect(() => {
    if (active && more && !Object.keys(errors).length && queue.length - index < 4 && !loading.current) void load();
  }, [active, index, queue.length, more]);
  useEffect(() => {
    if (!active || !after || after.item.entryEpisodeId) return;
    const timer = window.setTimeout(() => { void readMetadata(after.plugin, 'media.getDetail', { id: after.item.id }, false, false).catch(() => {}); }, 600);
    return () => clearTimeout(timer);
  }, [active, after?.plugin.meta.id, after?.plugin.revision, after?.item.id]);
  const retryButton = <button type="button" disabled={busy} onClick={()=>void load(false, "manual")}
    className="rounded-full px-5 py-3 bg-white text-black font-semibold disabled:opacity-60">{busy ? "正在重试…" : "重试片源"}</button>;
  return <div className="legacy-home">
    {current ? <PluginMediaDetail key={JSON.stringify([current.plugin.meta.id,current.plugin.revision,current.item.id])} active={active} plugin={current.plugin} mediaId={current.item.id} entryEpisodeId={current.item.entryEpisodeId} entryItem={current.item} manage={manage} onSwitch={(pluginId,mediaId,start)=>app.push({kind:"media",pluginId,mediaId,start})} presentation={{mode:"preview",title:current.item.title,queueIndex:index,total:queue.length,onNext:index+1<queue.length||more?next:undefined,onPrevious:index?previous:undefined,nextPreview:after?{title:after.item.title,poster:afterPoster}:undefined,previousPreview:before?{title:before.item.title,poster:beforePoster}:undefined}}/>
      : <div className="absolute inset-0 bg-black flex flex-col items-center justify-center gap-4 px-6 text-center text-white/75 text-sm">
          <Logo size={42}/>
          {!host.ready ? <p>正在加载…</p> : host.error ? <>
            <p role="alert">{host.error}</p>
            <button className="rounded-full px-5 py-3 bg-white/10" disabled={host.reloading} onClick={()=>void host.reload()}>{host.reloading?"正在重试…":"重试读取片源"}</button>
          </> : failures.length > 0 ? <>
            <p className="text-white font-semibold">{networkFailure && (busy || retries.current < retryDelays.length) ? "正在重新连接首页推荐…" : "首页推荐加载失败"}</p>
            <div role="alert" className="max-h-[30vh] overflow-y-auto break-words">
              {failures.map(([id,e])=><p key={id}>{e.message}</p>)}
            </div>
            {retryButton}
          </> : <p>{busy?"正在加载…":available.length?"暂无可播放内容":"添加片源后开始观看"}</p>}
          {host.ready&&!busy&&<button className="rounded-full px-5 py-3 bg-white/10" onClick={available.length?settings:manage}>{available.length?"选择片源":"添加片源"}</button>}
        </div>}
    {current && failures.length>0 && <details className="hpp-home-errors text-white">
      <summary>{failures.length} 个片源的推荐加载失败</summary>
      {failures.map(([id,e])=><Notice key={id} error={e.message}/>)}
      {retryButton}
    </details>}
  </div>;
}

export function SourcePicker({ plugins, close, manage }: { plugins: InstalledPlugin[]; close: () => void; manage: () => void }) {
  const { prefs, setPrefs, sourceTags } = useHost(), ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(prefs.homeMode), [ids, setIds] = useState(prefs.homeIds);
  const [tagId, setTagId] = useState("");
  const tag = sourceTags.find(item => item.id === tagId);
  const taggedIds = tag ? plugins.filter(plugin => tag.sourceIds.includes(plugin.meta.id)).map(plugin => plugin.meta.id) : [];
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const unregister = registerBackHandler(() => { close(); return true; }, 20);
    return () => { unregister(); dialog.close(); };
  }, []);
  return <dialog ref={ref} className="hpp-source-picker" aria-labelledby="source-picker-title" onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="hpp-picker-heading"><div><h2 id="source-picker-title">选择首页片源</h2><p>从选中的片源随机播放，选择会自动记住</p></div><button aria-label="关闭片源选择" onClick={close}><IClose size={20}/></button></div>
    <div className="hpp-segmented" role="group" aria-label="片源选择模式">{([["single", "单选"], ["multiple", "多选"], ["all", "全选"]] as const).map(([id, title]) => <button key={id} aria-pressed={mode === id} onClick={() => { setMode(id); if (id === "single") setIds(ids.filter(v => plugins.some(p => p.meta.id === v)).slice(0, 1)); }}>{title}</button>)}</div>
    {sourceTags.length > 0 && <div className="source-tag-home-shortcut">
      <SourceTagFilter tags={sourceTags} value={tag?.id ?? ""} label="按标签快速选源" onChange={setTagId}/>
      <button type="button" disabled={!taggedIds.length} onClick={() => {
        setMode("multiple");
        setIds(taggedIds);
      }}>选中此标签的片源</button>
    </div>}
    <div className="hpp-picker-list">{plugins.map(p => <label key={p.meta.id}><span className="hpp-plugin-icon"><IGrid size={20}/></span><span><strong>{p.meta.name}</strong><small>{p.meta.description || "已启用的数据源"}</small></span><input name="home-source" type={mode === "single" ? "radio" : "checkbox"} disabled={mode === "all"} checked={mode === "all" || ids.includes(p.meta.id)} onChange={e => setIds(mode === "single" ? [p.meta.id] : e.target.checked ? [...ids, p.meta.id] : ids.filter(id => id !== p.meta.id))}/></label>)}</div>
    {!plugins.length && <p className="hpp-muted">还没有可播放的片源。</p>}<footer><button onClick={() => { close(); manage(); }}>管理插件</button><button onClick={() => { setMode("multiple"); setIds([]); }}>清空选择</button><button className="primary" onClick={() => { setPrefs({ homeMode: mode, homeIds: ids }); close(); }}>保存选择</button></footer>
  </dialog>;
}
