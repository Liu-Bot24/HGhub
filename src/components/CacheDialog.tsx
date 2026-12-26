import { useEffect, useRef, useState } from "react";
import { offlineApi, type QueueOfflineRequest } from "../offlineApi";
import type { Episode } from "../plugins/protocol";
import { pluginError } from "../plugins/client";
import { registerBackHandler } from "../back";
import { IClose, IDownload } from "../icons";

export default function CacheDialog({
  pluginId,
  pluginName,
  mediaId,
  playlistId,
  title,
  current,
  episodes,
  loading = false,
  loadError = "",
  onRetryLoad,
  onLoadMore,
  loadingMore,
  selection,
  onClose,
  onOpenOffline,
}: {
  pluginId: string;
  pluginName: string;
  mediaId: string;
  playlistId?: string;
  title: string;
  current?: Episode | null;
  episodes: Episode[];
  loading?: boolean;
  loadError?: string;
  onRetryLoad?: () => void;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  selection?: {
    serverId?: string;
    streamIndex?: number;
    resolverId?: string;
    resolverHost?: string;
    resolverStreamIndex?: number;
    resolverServers?: Record<string, string>;
  };
  onClose: () => void;
  onOpenOffline: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const playable = episodes.filter(ep => !ep.locked);
  const defaultEpisode = playable.find(ep => ep.id === current?.id) || playable[0];
  const [scope, setScope] = useState<"current" | "all" | "custom">("current");
  const [picked, setPicked] = useState<string[]>(() => (defaultEpisode ? [defaultEpisode.id] : []));
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (defaultEpisode && picked.length === 0) setPicked([defaultEpisode.id]);
  }, [defaultEpisode?.id]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const unregister = registerBackHandler(() => {
      if (!busyRef.current) closeRef.current();
      return true;
    }, 20);
    return () => {
      unregister();
      if (dialog.open) dialog.close();
    };
  }, []);

  const targets = scope === "all"
    ? playable
    : scope === "custom"
      ? playable.filter(ep => picked.includes(ep.id))
      : defaultEpisode ? [defaultEpisode] : [];

  const toggleEpisode = (id: string) => {
    setPicked(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
  };

  const submit = async () => {
    if (!targets.length || targets.length > 500 || busy || loadingMore) return;
    setBusy(true);
    setError("");
    setNotice("");
    const request: QueueOfflineRequest = {
      pluginId,
      pluginName,
      mediaId,
      playlistId,
      title,
      episodes: targets.map(ep => ({
        id: ep.id,
        label: ep.label || `第 ${ep.index} 集`,
        index: ep.index,
      })),
      serverId: selection?.serverId,
      streamIndex: selection?.streamIndex ?? 0,
      resolverId: selection?.resolverId,
      resolverHost: selection?.resolverHost,
      resolverStreamIndex: selection?.resolverStreamIndex ?? 0,
      resolverServers: selection?.resolverServers ?? {},
    };
    try {
      const added = await offlineApi.queue(request);
      setNotice(added > 0 ? `已加入离线缓存队列（${added} 集），按顺序逐集下载。` : "所选分集已在缓存队列或已完成缓存。");
    } catch (e) {
      setError(pluginError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="hg-cache-dialog"
      aria-label="离线缓存"
      onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
      onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div className="p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-[16px] font-bold text-on flex items-center gap-2 min-w-0">
            <IDownload size={18} className="shrink-0 text-primary" />
            <span className="truncate">离线缓存 · {title}</span>
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="关闭离线缓存"
            title="关闭 Esc"
            className="w-8 h-8 -mt-1 -mr-1 rounded-full flex items-center justify-center text-mut hover:bg-s4 hover:text-on shrink-0 pressable"
          >
            <IClose size={18} />
          </button>
        </div>
        <p className="mt-1.5 text-xs text-mut">仅缓存手动选择的剧集，按集顺序下载并保存在本机私有缓存目录（上限 10 GB）。</p>
        {loading ? (
          <div className="mt-5 py-6 flex flex-col items-center justify-center gap-2.5 text-xs text-mut">
            {loadError ? (
              <>
                <p role="alert" className="text-danger text-center">{loadError}</p>
                {onRetryLoad && (
                  <button type="button" onClick={onRetryLoad}
                    className="h-8 px-3.5 rounded-(--r-ctl) bg-s3 hover:bg-s4 text-on pressable">
                    重新加载分集
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="w-6 h-6 spinner" />
                <span>正在读取作品分集…</span>
              </>
            )}
          </div>
        ) : playable.length === 0 ? (
          <p className="mt-4 py-4 text-xs text-mut">当前作品暂无可缓存分集。</p>
        ) : (
          <>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <button type="button" aria-pressed={scope === "current"} onClick={() => setScope("current")}
                className={`h-8 px-3 rounded-(--r-ctl) pressable ${scope === "current" ? "bg-pc text-on-pc font-semibold" : "bg-s3 text-on/80 hover:bg-s4"}`}>
                {current?.id === defaultEpisode?.id ? "仅当前集" : "首个可缓存分集"}{defaultEpisode ? `（${defaultEpisode.label || `第 ${defaultEpisode.index} 集`}）` : ""}
              </button>
              <button type="button" aria-pressed={scope === "all"} onClick={() => setScope("all")}
                className={`h-8 px-3 rounded-(--r-ctl) pressable ${scope === "all" ? "bg-pc text-on-pc font-semibold" : "bg-s3 text-on/80 hover:bg-s4"}`}>
                全部已加载分集（{playable.length} 集）
              </button>
              {playable.length > 1 && (
                <button type="button" aria-pressed={scope === "custom"} onClick={() => setScope("custom")}
                  className={`h-8 px-3 rounded-(--r-ctl) pressable ${scope === "custom" ? "bg-pc text-on-pc font-semibold" : "bg-s3 text-on/80 hover:bg-s4"}`}>
                  自选分集
                </button>
              )}
            </div>
            {scope === "custom" && (
              <div className="mt-3 rounded-(--r-sm) bg-s3/60 p-2.5">
                <div className="mb-2 flex items-center justify-between text-[11px] text-mut">
                  <span>已选 {targets.length} / {playable.length} 集</span>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setPicked(playable.map(ep => ep.id))} className="text-primary hover:underline">全选</button>
                    <button type="button" onClick={() => setPicked([])} className="hover:text-on">清空</button>
                  </div>
                </div>
                <div className="max-h-48 overflow-y-auto flex flex-wrap gap-1.5">
                  {playable.map(ep => {
                    const checked = picked.includes(ep.id);
                    return (
                      <button key={ep.id} type="button" aria-pressed={checked} onClick={() => toggleEpisode(ep.id)}
                        className={`h-7 px-2.5 rounded-(--r-ctl) text-xs pressable ${checked ? "bg-pc text-on-pc font-semibold" : "bg-s1 text-on/80 hover:bg-s4"}`}>
                        {ep.label || `第 ${ep.index} 集`}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
        {onLoadMore && <button type="button" disabled={busy || loadingMore} onClick={onLoadMore}
          className="mt-3 text-primary text-xs">{loadingMore ? "正在加载分集…" : "加载更多分集"}</button>}
        {!loading && loadError && <p role="alert" className="mt-3 text-xs text-danger">{loadError}</p>}
        {targets.length > 500 && <p role="alert" className="mt-3 text-xs text-danger">一次最多缓存 500 集，请使用自选分集分批添加。</p>}
        {notice && <p role="status" className="mt-3 text-xs text-primary">{notice}</p>}
        {error && <p role="alert" className="mt-3 text-xs text-danger">{error}</p>}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <button type="button" disabled={busy} onClick={onOpenOffline}
            className="h-9 px-3 rounded-(--r-ctl) text-xs text-primary hover:bg-s3 pressable">
            管理离线缓存
          </button>
          <div className="flex items-center gap-2">
            <button type="button" disabled={busy} onClick={onClose}
              className="h-9 px-4 rounded-(--r-ctl) bg-s3 text-xs text-on pressable">
              关闭
            </button>
            <button type="button" disabled={busy || loading || loadingMore || !targets.length || targets.length > 500} onClick={() => void submit()}
              className="h-9 px-4 rounded-(--r-ctl) bg-primary text-on-primary text-xs font-semibold pressable disabled:opacity-50">
              {busy ? "正在加入队列…" : `开始缓存 (${targets.length})`}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
