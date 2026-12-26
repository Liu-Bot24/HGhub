import { useEffect, useRef, useState, type ReactNode } from "react";
import { IClose, IDownload, IPlayF, IStar, IStarF } from "../icons";
import { registerBackHandler } from "../back";
import { SheetHandle } from "../components/ui";
import type { MediaDetail, MediaItem } from "./protocol";
import SafePosterImg from "./SafePosterImg";
import { pickAndUploadCustomCover, removeCustomCover, useCustomCover } from "./customCovers";

/** The same decision surface is used by discovery, search and the library. */
export default function MediaDetailSheet({ pluginId, mediaId, item, poster, source, favorite, onFavorite, onCache, cacheDisabled = false, onClose, onPlay, playLabel, busy, error, onRetry, children }: {
  pluginId?: string; mediaId?: string; item: MediaDetail | MediaItem | null; poster?: string; source: string; favorite: boolean;
  onFavorite: () => void; onCache?: () => void; cacheDisabled?: boolean; onClose: () => void; onPlay: () => void; playLabel: string;
  busy: boolean; error: string; onRetry: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null), close = useRef(onClose);
  close.current = onClose;
  const [expanded, setExpanded] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverError, setCoverError] = useState("");
  const customCover = useCustomCover(pluginId, mediaId);
  const canEditCover = !!pluginId && !!mediaId;

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const unregister = registerBackHandler(() => { close.current(); return true; }, 15);
    return () => { unregister(); dialog.close(); };
  }, []);

  const uploadCover = async () => {
    if (!pluginId || !mediaId || coverBusy) return;
    setCoverBusy(true);
    setCoverError("");
    try {
      await pickAndUploadCustomCover(pluginId, mediaId);
    } catch (e) {
      setCoverError(e instanceof Error ? e.message : "上传封面失败");
    } finally {
      setCoverBusy(false);
    }
  };

  const resetCover = async () => {
    if (!pluginId || !mediaId || coverBusy) return;
    setCoverBusy(true);
    setCoverError("");
    try {
      await removeCustomCover(pluginId, mediaId);
    } catch (e) {
      setCoverError(e instanceof Error ? e.message : "恢复封面失败");
    } finally {
      setCoverBusy(false);
    }
  };

  return <dialog ref={ref} data-sheet="" className="hg-detail-sheet" aria-labelledby="hg-detail-title"
    onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="hg-detail-frame">
      <SheetHandle onClose={onClose}/>
      <header className="hg-detail-heading"><h2 id="hg-detail-title">作品详情</h2><div>
        <button aria-label={favorite ? "取消本地收藏" : "本地收藏"} title={favorite ? "取消收藏" : "加入收藏"} aria-pressed={favorite} onClick={onFavorite} disabled={!item}>{favorite ? <IStarF size={23}/> : <IStar size={23}/>}</button>
        <button aria-label="关闭详情" title="关闭 Esc" onClick={onClose}><IClose size={22}/></button>
      </div></header>
      <div className="hg-detail-scroll">
        <div className="hg-detail-hero">
          <div className="hg-detail-cover-wrap">
            <div className="hg-detail-cover">
              <SafePosterImg pluginId={pluginId} mediaId={mediaId} src={poster} title={item?.title || "作品"} fallbackClassName="hg-detail-cover-fallback"/>
            </div>
            {canEditCover && <div className="hg-detail-cover-actions">
              <button type="button" disabled={coverBusy} onClick={() => void uploadCover()} title="选择本地图片替换封面">
                {coverBusy ? "上传中…" : customCover ? "更换封面" : "上传封面"}
              </button>
              {customCover && <button type="button" disabled={coverBusy} onClick={() => void resetCover()} title="恢复片源原始封面">恢复原图</button>}
            </div>}
          </div>
          <div><h1>{item?.title || "正在读取作品…"}</h1><p>{[item?.year, item?.episodeCount ? `共 ${item.episodeCount} 集` : item?.badge, source].filter(Boolean).join(" · ")}</p>
            {item?.score !== undefined && <strong className="hg-detail-score">★ {item.score.toFixed(1)} <small>分</small></strong>}
            <div className="hg-detail-tags">{item?.tags?.map(tag => <span key={tag}>{tag}</span>)}</div>
            {coverError && <p role="alert" className="text-xs text-danger mt-2">{coverError}</p>}
          </div>
        </div>
        <div className="hg-synopsis"><p className={expanded ? "" : "is-clamped"}>{item?.description || "暂无简介"}</p>{!!item?.description && item.description.length > 80 && <button aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? "收起" : "展开简介"}</button>}</div>
        {error && <div role="alert" className="hg-detail-error"><p>{error}</p><button onClick={onRetry}>重新加载</button></div>}
        {children}
      </div>
      <footer>
        <button className="hg-watch-action" onClick={onPlay} disabled={busy} autoFocus><IPlayF size={19}/>{playLabel}</button>
        {onCache && <button type="button" className="hg-detail-cache-btn" onClick={onCache} disabled={cacheDisabled} title="离线缓存"><IDownload size={18}/><span>离线缓存</span></button>}
      </footer>
    </div>
  </dialog>;
}
