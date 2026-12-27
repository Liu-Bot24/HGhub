import { registerBackHandler } from "../back";
import ConfirmDelete, { type DeleteRequest } from "../components/ConfirmDelete";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BrowseFrame, EmptySources, Notice, type OpenMedia } from "./BrowsePages";
import { useHost, libraryKey, type LibraryEntry } from "./HostContext";
import { onPluginAuthFailure, onPluginAuthSuccess, pluginCommand, pluginError, type InstalledPlugin } from "./client";
import { usePluginRequests } from "./usePluginRequests";
import { useAssetUrls } from "./MediaCards";
import { assetGeneration, ensureAssetUrls, peekAssetUrl, subscribeAssetPool } from "./assetPool";
import SafePosterImg from "./SafePosterImg";
import { pickAndUploadCustomCover, removeCustomCover, useCustomCover } from "./customCovers";
import type { ImageRef, UserProfile } from "./protocol";
import CloudLibrary from "./CloudLibrary";
import { isMobile, isTV } from "../environment";
import { pendingUpdates } from "./updateClient";
import { ICpu, IChevR, IClose, IDownload, ISettings, IStar, IHist, IUser } from "../icons";
import { useStore } from "../store";

export default function LibraryPage({ open, manage, settings }: { open: OpenMedia; manage: (id?: string) => void; settings: () => void }) {
  const host = useHost(), app = useStore(), request = usePluginRequests(), [kind, setKind] = useState<"favorite" | "cloud" | "history">(isTV?"history":"favorite");
  const [managing,setManaging]=useState(false);
  const [trackingOnly, setTrackingOnly] = useState(false);
  const [deletion, setDeletion] = useState<DeleteRequest>();
  const [filter,setFilter]=useState("");
  const [selecting, setSelecting] = useState(false), [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inScope = host.library.filter(e => host.prefs.mature || !host.plugins.find(p => p.meta.id === e.pluginId)?.meta.mature);
  const visible = inScope.filter(e => kind === "history" ? !!e.lastProgress : trackingOnly ? e.tracking : e.favorite)
    .filter(e=>e.item.title.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()))
    .sort((a, b) => kind === "history" ? (b.lastProgress?.at || 0) - (a.lastProgress?.at || 0) : b.updatedAt - a.updatedAt);
  useEffect(() => { setSelecting(false); setSelected([]); scrollRef.current?.scrollTo({ top: 0 }); }, [kind, filter]);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    if (app.tab !== "profile" || app.stack.length || !selecting) return;
    return registerBackHandler(() => { setSelecting(false); setSelected([]); return true; }, 10);
  }, [app.tab, app.stack.length, selecting]);
  useEffect(()=>{
    if(!isTV||!managing||selecting||app.tab!=="profile"||app.stack.length)return;
    return registerBackHandler(()=>{setManaging(false);return true;},10);
  },[managing,selecting,app.tab,app.stack.length]);
  const selectedEntries = visible.filter(entry => selected.includes(libraryKey(entry.pluginId, entry.mediaId)));
  const removeHistory = async (all: boolean, confirmed = false) => {
    const title = all ? "清空本机观看历史？" : `删除选中的 ${selectedEntries.length} 条观看历史？`;
    if (!confirmed && isMobile) {
      setDeletion({ title, description:"这些作品所有分集的本机进度会一起清除，收藏和追更会保留。",
        confirm: all ? "清空历史" : "删除所选", remove: () => void removeHistory(all, true) });
      return;
    }
    if (!isMobile && !window.confirm(title + "收藏不会被删除。")) return;
    setBusy(true); setError("");
    try {
      if (all) await pluginCommand("library.history.clear");
      else await pluginCommand("library.history.remove", { items: selectedEntries.map(({pluginId,mediaId}) => ({pluginId,mediaId})) });
      await host.refreshLibrary(); setSelected([]); setSelecting(false);
      setNotice(all ? "已清空观看历史" : `已删除 ${selectedEntries.length} 条观看记录`);
    } catch (e) { setError(pluginError(e)); } finally { setBusy(false); }
  };
  const removeSingleHistory = async (entry: LibraryEntry, confirmed = false) => {
    if (isMobile && !confirmed) {
      setDeletion({ title:"删除观看记录？",
        description:`《${entry.item.title}》所有分集的本机进度会一起清除，收藏和追更会保留。`,
        confirm:"删除记录", remove: () => void removeSingleHistory(entry,true) });
      return;
    }
    setBusy(true); setError("");
    try {
      await pluginCommand("library.history.remove", { items: [{ pluginId: entry.pluginId, mediaId: entry.mediaId }] });
      await host.refreshLibrary();
      setNotice(`已删除「${entry.item.title}」的观看记录`);
    } catch (e) { setError(pluginError(e)); } finally { setBusy(false); }
  };
  const checkUpdates = async () => {
    setBusy(true); setError(""); setNotice(""); let count = 0;
    try {
      for (const source of host.sources.filter(p => p.methods.includes("updates.check"))) {
        const entries = host.library.filter(e => e.pluginId === source.meta.id && e.tracking);
        for (let i = 0; i < entries.length; i += 50) {
          const batch = entries.slice(i, i + 50);
          try {
            const results = await request<{ mediaId: string; latestLabel?: string; episodeCount?: number; updatedAt?: number }[]>("call", { id: source.meta.id, method: "updates.check", args: { items: batch.map(e => ({ mediaId: e.mediaId, episodeCount: e.item.episodeCount, updatedAt: e.item.updatedAt })) } });
            for (const result of results) {
              const entry = batch.find(e => e.mediaId === result.mediaId); if (!entry) continue;
              await pluginCommand("library.put", { pluginId: source.meta.id, item: { ...entry.item, episodeCount: result.episodeCount ?? entry.item.episodeCount, updatedAt: result.updatedAt ?? entry.item.updatedAt }, latestLabel: result.latestLabel || "有更新" }); count++;
            }
          } catch (e) { setError(`${source.meta.name}：${pluginError(e)}`); }
        }
      }
      await host.refreshLibrary(); setNotice(`已检查追更，${count} 部作品有变化`);
    } finally { setBusy(false); }
  };
  const coverUrls = useLibraryCoverUrls(host.library, host.sources);
  const accounts = host.sources.filter(p => p.methods.includes("auth.getProfile") || p.methods.includes("library.listMedia"));
  const tabs = <nav className="hpp-library-tabs" aria-label="片库分栏">{(isTV ? [["history","继续观看",IHist],["favorite","我的收藏",IStar],["cloud","来自片源",IUser]] as const : [["favorite","收藏",IStar],["cloud","来自片源",IUser],["history","历史",IHist]] as const).map(([id,label,Icon])=><button key={id} aria-pressed={kind===id} onClick={()=>{setKind(id);setManaging(false);}}><Icon size={15}/>{label}{!isMobile&&id!=="cloud"&&" ("+inScope.filter(e=>id==="history"?e.lastProgress:e.favorite).length+")"}</button>)}{isTV&&kind!=="cloud"&&<button className="tv-manage" aria-expanded={managing} onClick={()=>setManaging(v=>!v)}>{managing?"收起管理":"管理"}</button>}</nav>;
  const pluginEntry = <button className="library-plugin-entry" onClick={()=>manage()}><span className="library-plugin-icon"><ICpu size={20}/></span><span><strong>{isMobile?"插件中心":"管理片源插件"}</strong>{isMobile&&<small>{host.sources.length} 个来源已启用 · 导入、账号与线路</small>}</span>{pendingUpdates(host.updates).length>0&&<span className="library-update-badge">{pendingUpdates(host.updates).length} 个更新</span>}<IChevR size={16}/></button>;
  const offlineEntry = <button className="library-plugin-entry" onClick={()=>app.push({kind:"offline"})}><span className="library-plugin-icon"><IDownload size={20}/></span><span><strong>离线缓存</strong>{isMobile&&<small>查看下载进度与本机离线播放</small>}</span><IChevR size={16}/></button>;
  return <div className={"hpp-page hpp-library-page refined-page"+(isMobile?" refined-mobile":"")}><header className="hpp-header"><div><h1>{isTV?"我的片库":isMobile?"我的":"我的片库"}</h1>{!isMobile&&<p className="library-subtitle">本地收藏、跨片源续播进度与追更动态仅保存在本机</p>}</div>{!isMobile&&<div className="flex items-center gap-2 ml-auto">{offlineEntry}{pluginEntry}</div>}{!isTV&&<button aria-label="设置" onClick={settings} className="library-settings"><ISettings size={21}/></button>}</header>{isMobile&&tabs}<div ref={scrollRef} className="hpp-scroll"><div className="hpp-content">
    {isMobile&&!isTV&&<div className="flex flex-col gap-2">{pluginEntry}{offlineEntry}</div>}<div className="library-control-bar" hidden={isTV&&!managing&&!selecting&&!filter}>{!isMobile&&tabs}
<div className="library-filter-wrap" hidden={kind==="cloud"}><input className="library-filter" aria-label="筛选片库作品" placeholder="筛选片库作品…" value={filter} onChange={e=>setFilter(e.target.value)}/>{filter&&<button type="button" className="library-filter-clear" aria-label="清空筛选" title="清空" onClick={()=>setFilter("")}><IClose size={13}/></button>}</div><span className="library-count" hidden={kind==="cloud"}>{visible.length} {kind==="history"?"条记录":"部作品"}{isMobile&&!isTV?" · 仅保存在本机":""}</span>      <div className="hpp-library-toolbar" hidden={kind==="cloud"}>{kind==="favorite"?<><button aria-pressed={trackingOnly} onClick={()=>setTrackingOnly(v=>!v)}>只看追更</button>{(!isMobile||trackingOnly)&&<button disabled={busy} onClick={()=>void checkUpdates()}>{busy?"检查中…":"检查追更"}</button>}</>:<>{selecting?<><button disabled={busy} onClick={()=>setSelected(visible.slice(0,500).map(e=>libraryKey(e.pluginId,e.mediaId)))}>{visible.length>500?"选择前 500 条":"全选当前列表"}</button><button disabled={busy||!selectedEntries.length} onClick={()=>void removeHistory(false)}>删除所选 ({selectedEntries.length})</button><button disabled={busy} onClick={()=>{setSelecting(false);setSelected([]);}}>取消选择</button></>:<><button disabled={busy||!visible.length} onClick={()=>setSelecting(true)}>选择历史</button><button disabled={busy||!visible.length||!!filter.trim()} title={filter.trim()?"请先清空筛选，或选择历史后删除":undefined} onClick={()=>void removeHistory(true)}>清空观看历史</button></>}</>}</div></div>    <Notice error={error || host.error}/>{notice && <p role="status" className="library-status-notice">{notice}</p>}
    {kind === "cloud" ? <><p className="hpp-library-caption">登录各片源，查看它们的收藏与观看记录。</p>{accounts.map(p=><Account key={p.meta.id+p.revision} plugin={p} open={open} manage={()=>manage(p.meta.id)}/>)}{!accounts.length&&<div className="hpp-empty"><IUser size={36}/><h2>还没有可用的片源账号</h2><p>添加支持账号或云端片库的数据源后，即可在这里查看。</p><button onClick={()=>manage()}>前往插件中心</button></div>}</> : <>

      {kind==="favorite"&&!trackingOnly&&visible.some(e=>e.tracking)&&<section className="library-tracking"><h2>正在追更 · 最新动态</h2><div>{visible.filter(e=>e.tracking).map(entry=>{const key=libraryKey(entry.pluginId,entry.mediaId);return <LibraryCard key={key} entry={entry} coverUrl={coverUrls[key]} open={open} history={false} busy={busy} onNotice={setNotice} fail={setError} compact/>;})}</div></section>}
      <h2 className="library-grid-title">{kind==="history"?"观看历史":trackingOnly?"追更中的作品":"全部收藏"}</h2><section className={"hpp-local-library"+(kind==="history"?" library-history":"")+(managing?" tv-managing":"")}>{visible.map(entry=>{const key=libraryKey(entry.pluginId,entry.mediaId);return <LibraryCard key={key} entry={entry} coverUrl={coverUrls[key]} open={open} history={kind==="history"} busy={busy} onDeleteHistory={kind==="history"?()=>void removeSingleHistory(entry):undefined} onNotice={setNotice} fail={setError} selection={kind==="history"&&selecting?{checked:selected.includes(key),disabled:busy||selected.length>=500&&!selected.includes(key),change:checked=>setSelected(old=>checked?[...old,key]:old.filter(k=>k!==key))}:undefined}/>;})}</section>
      {!visible.length&&<div className="hpp-empty">{kind==="history"?<IHist size={38}/>:<IStar size={38}/>}<h2>{kind==="history"?"你的下一段故事，从这里继续":trackingOnly?"还没有追更作品":"把喜欢的作品，留在这里"}</h2><p>{kind==="history"?"播放过的作品与观看进度会自动保存。":"在播放器或作品详情中收藏，无需登录。"}</p></div>}
    </>}
  </div></div>
    {deletion && <ConfirmDelete request={deletion} dismiss={()=>setDeletion(undefined)}/>}
  </div>;
}
function useLibraryCoverUrls(entries: LibraryEntry[], sources: InstalledPlugin[]): Record<string, string> {
  const [, setTick] = useState(0);
  useEffect(() => subscribeAssetPool(() => setTick(v => v + 1)), []);
  const activeIds = new Set(sources.map(s => s.meta.id));
  const grouped = new Map<string, ImageRef[]>();
  const urls: Record<string, string> = {};
  for (const entry of entries) {
    if (!entry.item.cover || !activeIds.has(entry.pluginId)) continue;
    const key = libraryKey(entry.pluginId, entry.mediaId);
    const cached = peekAssetUrl(entry.pluginId, entry.item.cover);
    if (cached) {
      urls[key] = cached;
    } else {
      let bucket = grouped.get(entry.pluginId);
      if (!bucket) { bucket = []; grouped.set(entry.pluginId, bucket); }
      bucket.push(entry.item.cover);
    }
  }
  const missingEncoded = JSON.stringify([...grouped.entries()]);
  useEffect(() => {
    for (const [pluginId, assets] of grouped) {
      void ensureAssetUrls(pluginId, assets);
    }
  }, [missingEncoded, assetGeneration()]);
  return urls;
}
function LibraryCard({entry,coverUrl,open,history,busy=false,onDeleteHistory,onNotice,fail,compact=false,selection}:{compact?:boolean;coverUrl?:string;entry:LibraryEntry;open:OpenMedia;history:boolean;busy?:boolean;onDeleteHistory?:()=>void;onNotice?:(msg:string)=>void;fail:(error:string)=>void;selection?:{checked:boolean;disabled:boolean;change:(checked:boolean)=>void}}) {
  const host=useHost(),plugin=host.sources.find(p=>p.meta.id===entry.pluginId),installed=host.plugins.find(p=>p.meta.id===entry.pluginId);
  const progress=entry.lastProgress;
  const finished = progress?.completed && progress.positionSec===0;
  const customCover = useCustomCover(entry.pluginId, entry.mediaId);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => { if (menuRef.current) menuRef.current.open = false; };

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || !menuOpen) return;
    const place = () => {
      const trigger = el.querySelector("summary")!.getBoundingClientRect();
      const popup = el.querySelector<HTMLElement>(".library-menu-popover")!;
      const barTop = document.querySelector(".hg-tabbar")?.getBoundingClientRect().top ?? window.innerHeight;
      const above = trigger.top - 8, below = barTop - trigger.bottom - 8;
      const up = below < popup.scrollHeight && above > below;
      popup.style.maxHeight = Math.max(0, up ? above : below) + "px";
      popup.style.top = Math.max(8,Math.min(barTop - popup.offsetHeight - 8,up ? trigger.top - popup.offsetHeight : trigger.bottom)) + "px";
      popup.style.left = Math.max(8, Math.min(trigger.right, window.innerWidth - 8) - popup.offsetWidth) + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el.querySelector(".library-menu-popover")!);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    const onOutside = (e: PointerEvent) => { if (el.open && !el.contains(e.target as Node)) el.open = false; };
    const onKey = (e: KeyboardEvent) => { if (el.open && e.key === "Escape") { e.stopPropagation(); el.open = false; } };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("scroll", place, true);
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [menuOpen]);

  const uploadCover = async () => {
    closeMenu();
    try {
      const uploaded = await pickAndUploadCustomCover(entry.pluginId, entry.mediaId);
      if (uploaded) onNotice?.(`已更新「${entry.item.title}」的自定义封面`);
    } catch (e) {
      fail(e instanceof Error ? e.message : "上传封面失败");
    }
  };
  const resetCover = async () => {
    closeMenu();
    try {
      await removeCustomCover(entry.pluginId, entry.mediaId);
      onNotice?.(`已恢复「${entry.item.title}」的默认封面`);
    } catch (e) {
      fail(e instanceof Error ? e.message : "恢复封面失败");
    }
  };

  return <article onContextMenu={event=>{if(selection||!menuRef.current)return;event.preventDefault();menuRef.current.open=true;menuRef.current.querySelector('summary')?.focus();}} className={"hpp-local-entry"+(compact?" library-tracking-card":"")}>{selection&&<label className="history-selection"><input type="checkbox" aria-label={"选择历史 · "+entry.item.title} checked={selection.checked} disabled={selection.disabled} onChange={e=>selection.change(e.target.checked)}/>选择</label>}<button className="hpp-library-cover" aria-label={selection ? `切换选择 · ${entry.item.title}` : history ? "继续观看" : "查看作品"} disabled={selection ? selection.disabled : !plugin?.methods.includes("media.getDetail")} onClick={()=>selection ? selection.change(!selection.checked) : open(entry.pluginId,entry.mediaId)}><div className="hpp-poster"><SafePosterImg pluginId={entry.pluginId} mediaId={entry.mediaId} src={coverUrl} title={entry.item.title}/>{!compact&&<small>{!plugin?"来源不可用":entry.latestLabel|| (history?"继续观看":entry.tracking?"追更中":"已收藏")}</small>}{progress?.durationSec&&<progress max={progress.durationSec} value={finished ? progress.durationSec : progress.positionSec}/>}</div><h3>{entry.item.title}</h3></button>
    {!isMobile && history && onDeleteHistory && !selection && !compact && <button type="button" className="library-quick-delete" aria-label={"删除历史 · "+entry.item.title} title="删除此条观看记录" disabled={busy} onClick={e=>{e.stopPropagation();onDeleteHistory();}}><IClose size={14}/></button>}
    <p className="hpp-muted">{installed?.meta.name||"来源已移除"}{finished ? " · 已看完本集" : history&&progress?` · 看到 ${Math.floor(progress.positionSec/60)}:${String(Math.floor(progress.positionSec%60)).padStart(2,"0")}`:""}</p>{compact&&<button className="primary library-continue" disabled={!plugin?.methods.includes("media.getDetail")} onClick={()=>open(entry.pluginId,entry.mediaId)}>{progress?"继续观看":"查看作品"}</button>}
    <details hidden={!!selection} ref={menuRef} className="library-card-menu" onToggle={e=>{setMenuOpen(e.currentTarget.open);if(e.currentTarget.open){document.querySelectorAll<HTMLDetailsElement>(".library-card-menu[open]").forEach(other=>{if(other!==e.currentTarget)other.open=false;});}}}>
      <summary aria-label={"管理作品 · "+entry.item.title} title="更多操作">{isTV?"更多":"•••"}</summary>
      <div className="library-menu-popover">
        {plugin?.methods.includes("media.getDetail") && <button type="button" onClick={()=>{closeMenu();open(entry.pluginId,entry.mediaId,{openDetail:true});}}>查看作品详情</button>}
        {history && onDeleteHistory && <button type="button" className="danger" disabled={busy} onClick={()=>{closeMenu();onDeleteHistory();}}>删除此条历史</button>}
        <button type="button" onClick={()=>{closeMenu();void host.put(entry.pluginId,entry.item,{favorite:!entry.favorite}).then(()=>onNotice?.(entry.favorite?`已取消收藏「${entry.item.title}」`:`已收藏「${entry.item.title}」`)).catch(e=>fail(pluginError(e)));}}>{entry.favorite?"取消本地收藏":"加入本地收藏"}</button>
        {(entry.favorite || entry.tracking) && <button type="button" onClick={()=>{closeMenu();void host.put(entry.pluginId,entry.item,{tracking:!entry.tracking}).catch(e=>fail(pluginError(e)));}}>{entry.tracking?"取消追更":"加入追更"}</button>}
        <button type="button" onClick={()=>void uploadCover()}>{customCover?"更换自定义封面":"上传自定义封面"}</button>
        {customCover && <button type="button" onClick={()=>void resetCover()}>恢复默认封面</button>}
        <AssociatedSources entry={entry} open={open}/>
      </div>
    </details>
  </article>;
}
function AssociatedSources({ entry, open }: { entry: LibraryEntry; open: OpenMedia }) {
  const host = useHost(), request = usePluginRequests(), [expanded, setExpanded] = useState(false);
  const [sources, setSources] = useState<LibraryEntry[]>([]), [error, setError] = useState("");
  useEffect(() => {
    if (!expanded) return;
    let live = true;
    void request<LibraryEntry[]>("library.sources.get", { pluginId: entry.pluginId, mediaId: entry.mediaId }).then(result => { if (live) setSources(result); }).catch(e => { if (live) setError(pluginError(e)); });
    return () => { live = false; request.cancelAll(); };
  }, [expanded, entry.pluginId, entry.mediaId, request]);
  return <div><button aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>关联来源</button>{expanded && <><Notice error={error}/>{sources.filter(e => host.prefs.mature || !host.plugins.find(p => p.meta.id === e.pluginId)?.meta.mature).map(source => {
    const plugin = host.sources.find(p => p.meta.id === source.pluginId);
    return <p key={libraryKey(source.pluginId, source.mediaId)}><button disabled={!plugin?.methods.includes("media.getDetail")} onClick={() => open(source.pluginId, source.mediaId)}>{source.item.title} · {plugin?.meta.name || source.pluginId}{plugin ? "" : " · 来源不可用"}</button></p>;
  })}{!sources.length && !error && <p className="hpp-muted">尚未关联其他来源</p>}</>}</div>;
}
function Account({ plugin: p, open, manage }: { plugin: InstalledPlugin; open: OpenMedia; manage: () => void }) {
  const request = usePluginRequests(), epoch = useRef(0);
  const [profile, setProfile] = useState<UserProfile | null>(null), [error, setError] = useState("");
  const avatar = useAssetUrls(p.meta.id, profile?.avatar ? [profile.avatar] : []);
  const getProfile = () => {
    const n = ++epoch.current;
    if (p.methods.includes("auth.getProfile")) void request<UserProfile | null>("call", { id: p.meta.id, method: "auth.getProfile", args: {} }).then(r => { if (n === epoch.current) setProfile(r); }).catch(e => { if (n === epoch.current) setError(pluginError(e)); });
  };
  useEffect(() => { getProfile(); return () => { epoch.current++; }; }, [p.meta.id]);
  useEffect(() => onPluginAuthFailure(f => { if (f.id === p.meta.id) { epoch.current++; setProfile(null); if (!f.silent) setError(f.message); } }), [p.meta.id]);
  useEffect(() => onPluginAuthSuccess(id => { if (id === p.meta.id) { setError(""); getProfile(); } }), [p.meta.id]);
  return <section className="hpp-account"><div className="hpp-section-title"><h3>{p.meta.name}</h3><button onClick={manage}>账号与操作</button></div><Notice error={error}/>{profile ? <div className="hpp-profile">{avatar[0] && <img src={avatar[0]} alt=""/>}<strong>{profile.name}</strong><p>{profile.description}</p></div> : p.methods.includes("auth.getProfile") && <p className="hpp-muted">未登录此插件</p>}
    {p.methods.includes("library.listMedia") && (!p.methods.includes("auth.getProfile") || profile) && <CloudLibrary plugin={p} open={open}/>}
  </section>;
}
