import { useEffect, useRef, useState } from "react";
import { offlineApi, type OfflineJob, type OfflinePlayPayload, type OfflineState, type OfflineStatus } from "../offlineApi";
import { useStore } from "../store";
import { isMobile } from "../environment";
import { IBack, IDownload } from "../icons";
import Feed from "../components/Feed";
import ConfirmDelete, { type DeleteRequest } from "../components/ConfirmDelete";
import { pluginCommand, pluginError } from "../plugins/client";
import { useHost, type LocalProgress } from "../plugins/HostContext";
import { observedPlaybackStatus, resumePosition } from "../plugins/watchStatus";

const labels: Record<OfflineStatus, string> = {
  queued: "等待缓存",
  downloading: "正在缓存",
  ready: "可离线观看",
  failed: "缓存失败",
  cancelled: "已取消",
  interrupted: "已中断",
};

const formatBytes = (n: number) => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`;

export default function Offline({ onBack }: { onBack: () => void }) {
  const { push, stack } = useStore();
  const visible = stack[stack.length-1]?.kind === "offline";
  const [loadError, setLoadError] = useState("");
  const [data, setData] = useState<OfflineState | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState("");
  const [deletion, setDeletion] = useState<DeleteRequest>();
  const interrupted = data?.items.filter(job => job.status === "interrupted") ?? [];

  useEffect(() => {
    let alive = true;
    if (!visible || pending) return;
    let timer: number | undefined;
    const load = async () => {
      try {
        const result = await offlineApi.list();
        if (alive) { setData(result); setLoadError(""); }
      } catch (e) {
        if (alive) setLoadError(pluginError(e));
      } finally {
        if (alive) timer = window.setTimeout(load, 1500);
      }
    };
    void load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [visible, pending]);

  const act = async (key: string, action: () => Promise<unknown>, successMessage?: string) => {
    setPending(key);
    setError("");
    setNotice("");
    try {
      await action();
      setData(await offlineApi.list());
      if (successMessage) setNotice(successMessage);
    } catch (e) {
      setError(pluginError(e));
    } finally {
      setPending("");
    }
  };

  const remove = (job: OfflineJob) => {
    const perform = () => void act(job.key, () => offlineApi.remove(job.key), isMobile ? "已删除缓存" : "已移入回收站");
    if (!isMobile) return perform();
    setDeletion({
      title: "删除这集缓存？",
      description: `《${job.title}》${job.episodeLabel} 的本地文件和缓存记录将被删除，观看进度会保留。`,
      confirm: "确认删除", remove: perform,
    });
  };

  return (
    <div className={`hpp-page refined-page absolute inset-0 bg-bg flex flex-col ${isMobile ? "refined-mobile" : ""}`}>
      <header className="hpp-header shrink-0" style={{ paddingTop: "calc(var(--sat, 0px) + 12px)" }}>
        <div className="flex items-center gap-3 min-w-0">
          <button onClick={onBack} aria-label="返回" className="w-10 h-10 shrink-0 flex items-center justify-center hover:bg-s3 rounded-(--r-sm)">
            <IBack size={20} />
          </button>
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-on">离线缓存</h1>
            <p className="text-xs text-mut mt-0.5">
              {data ? `${formatBytes(data.used)} / ${formatBytes(data.limit)}` : "读取本地缓存…"} · 按集顺序下载 · 可完全离线观看
            </p>
          </div>
        </div>
        {!isMobile && (
          <div className="hpp-header-tools">
            <button
              type="button"
              disabled={!!pending}
              onClick={() => void act("folder", () => offlineApi.openFolder())}
              className="px-3 h-9 bg-s3 hover:bg-s4 text-xs rounded-(--r-ctl) pressable"
            >
              在资源管理器中打开
            </button>
          </div>
        )}
      </header>
      <div className="hpp-scroll flex-1 min-h-0 scroll-y">
        <div className="hpp-content">
          {notice && <p role="status" className="text-xs text-primary mb-3">{notice}</p>}
          {(error || loadError) && <p role="alert" className="hpp-error mb-3">{error || loadError}</p>}
          {interrupted.length > 0 && <div className="offline-interrupted">
            <span>上次中断的分集需要重新下载</span>
            <button type="button" disabled={!!pending} onClick={()=>void act("requeue", async()=>{
              for (const job of interrupted) await offlineApi.retry(job.key);
            }, "已将中断的分集重新加入队列")}>重新排队（{interrupted.length}）</button>
          </div>}
          {data?.items.length ? (
            <div className="offline-job-grid">
              {data.items.map((job: OfflineJob) => (
                <article key={job.key} className="bg-s2 rounded-(--r-md) p-4">
                  <div className="flex items-start gap-3">
                    <IDownload size={22} className="text-primary shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <h2 className="font-semibold text-sm text-on break-words">
                        {job.title} · {job.episodeLabel}
                      </h2>
                      <p className="text-xs text-mut mt-1">
                        {job.pluginName} · {labels[job.status]} · {formatBytes(job.bytes)}
                        {job.total > 0 ? ` · ${job.completed}/${job.total}` : ""}
                      </p>
                    </div>
                  </div>
                  {job.status === "downloading" && (
                    <progress aria-label="缓存进度" value={job.completed} max={job.total || 1} className="w-full h-1.5 mt-3 accent-primary" />
                  )}
                  {job.error && <p className="text-danger text-xs mt-2 break-words">{job.error}</p>}
                  <div className="flex flex-wrap gap-2 mt-3 text-xs">
                    {job.status === "ready" && (
                      <button
                        type="button"
                        onClick={() => push({ kind: "offline-play", jobKey: job.key })}
                        className="offline-play-action px-4 h-9 bg-primary text-on-primary rounded-(--r-ctl) font-semibold pressable"
                      >
                        离线播放
                      </button>
                    )}
                    {!isMobile && job.status !== "queued" && (
                      <button
                        type="button"
                        disabled={!!pending}
                        onClick={() => void act(job.key, () => offlineApi.openFolder(job.key))}
                        className="px-3.5 h-9 bg-s3 hover:bg-s4 rounded-(--r-ctl) pressable"
                      >
                        在资源管理器中打开
                      </button>
                    )}
                    {job.status === "queued" || job.status === "downloading" ? (
                      <button
                        type="button"
                        disabled={!!pending}
                        onClick={() => void act(job.key, () => offlineApi.cancel(job.key), "已取消缓存任务")}
                        className="px-3.5 h-9 bg-s3 hover:bg-s4 rounded-(--r-ctl) pressable"
                      >
                        取消缓存
                      </button>
                    ) : (
                      <>
                        {(job.status === "failed" || job.status === "cancelled" || job.status === "interrupted") && (
                          <button
                            type="button"
                            disabled={!!pending}
                            onClick={() => void act(job.key, () => offlineApi.retry(job.key), "已重新加入缓存队列")}
                            className="px-3.5 h-9 bg-s3 hover:bg-s4 rounded-(--r-ctl) pressable"
                          >
                            重新缓存
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!!pending}
                          onClick={() => remove(job)}
                          className="px-3.5 h-9 bg-s3 hover:bg-s4 text-mut rounded-(--r-ctl) pressable"
                        >
                          {isMobile ? "删除缓存" : "移入回收站"}
                        </button>
                      </>
                    )}
                  </div>
                </article>
              ))}
            </div>
          ) : data ? (
            <div className="hpp-empty">
              <IDownload size={32} />
              <h2>还没有离线缓存</h2>
              <p>在作品详情或播放器中点击“离线缓存”，选择当前集或整部剧。</p>
            </div>
          ) : null}
        </div>
      </div>
      {deletion && <ConfirmDelete request={deletion} dismiss={()=>setDeletion(undefined)}/>}
    </div>
  );
}

export function OfflinePlayer({ initialKey, active, onBack }: { initialKey: string; active: boolean; onBack: () => void }) {
  const { setWatching } = useStore();
  const { prefs, refreshLibrary } = useHost();
  const saves = useRef(Promise.resolve());
  const resume = useRef(0);
  const record = useRef<{
    job: OfflineJob; seconds: number; duration?: number; playing: boolean;
    dirty: boolean; ended: boolean; lastSave: number;
  } | null>(null);
  const [saveError, setSaveError] = useState("");
  const flush = () => {
    const state = record.current;
    if (!state?.dirty) return;
    const {job, seconds, duration, ended} = state;
    state.dirty = false;
    state.lastSave = Date.now();
    saves.current = saves.current.then(async () => {
      const work = {pluginId:job.pluginId, mediaId:job.mediaId};
      if (!await pluginCommand("library.get", work)) {
        await pluginCommand("library.put",{pluginId:job.pluginId,item:{id:job.mediaId,title:job.title}});
      }
      await pluginCommand("library.progress.set", {
        ...work, playlistId:job.playlistId ?? undefined, episodeId:job.episodeId,
        positionSec:ended ? 0 : seconds, durationSec:duration,
        completed:observedPlaybackStatus(seconds,duration,ended)==="completed",
      });
      await refreshLibrary();
      setSaveError("");
    }).catch(e => setSaveError("离线进度未保存 · " + pluginError(e)));
  };
  const [currentKey, setCurrentKey] = useState(initialKey);
  const [payload, setPayload] = useState<OfflinePlayPayload | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);

  useEffect(() => {
    setWatching(active);
    return () => setWatching(false);
  }, [active, setWatching]);

  useEffect(() => {
    let alive = true;
    setBusy(true);
    setError("");
    setPayload(null);
    void offlineApi.play(currentKey)
      .then(async result => {
        const {job} = result;
        await saves.current;
        if (!alive) return;
        const progress = await pluginCommand<LocalProgress | null>("library.progress.get",{
          pluginId:job.pluginId,mediaId:job.mediaId,playlistId:job.playlistId ?? undefined,episodeId:job.episodeId,
        });
        if (!alive) return;
        resume.current = resumePosition(progress);
        record.current = {job,seconds:resume.current,playing:false,dirty:false,ended:false,lastSave:0};
        setPayload(result);
      })
      .catch(e => { if (alive) setError(pluginError(e)); })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; flush(); record.current = null; };
  }, [currentKey, round]);

  const siblings = payload?.siblings ?? [];
  const currentIndex = siblings.findIndex(item => item.key === currentKey);
  const prevJob = currentIndex > 0 ? siblings[currentIndex - 1] : undefined;
  const nextJob = currentIndex >= 0 && currentIndex + 1 < siblings.length ? siblings[currentIndex + 1] : undefined;

  const episodesPanel = siblings.length > 1 ? (
    <div className="hg-episode-picker">
      <div className="hg-section-title">
        <h3>已缓存分集</h3>
        <span>共 {siblings.length} 集</span>
      </div>
      <div className="hpp-episodes hpp-episodes-labeled">
        {siblings.map(item => (
          <button
            key={item.key}
            className={item.key === currentKey ? "selected" : ""}
            aria-pressed={item.key === currentKey}
            onClick={() => setCurrentKey(item.key)}
          >
            <span>{item.episodeLabel}</span>
            {item.key === currentKey && <i aria-hidden="true">▮▮▮</i>}
          </button>
        ))}
      </div>
    </div>
  ) : undefined;

  return (
    <div className="legacy-media-page hg-watching absolute inset-0 bg-black">
      <Feed
        mode="full"
        media={payload?.media ?? null}
        preparing={busy && !payload}
        active={active}
        position={resume.current}
        error={error}
        onRetry={() => setRound(v => v + 1)}
        title={payload?.job.title || "离线缓存播放"}
        author={payload ? `${payload.job.pluginName} · 离线缓存` : "离线缓存"}
        episodeLabel={payload?.job.episodeLabel}
        episodeNumber={siblings.length ? Math.max(1, siblings.findIndex(item => item.key === currentKey) + 1) : undefined}
        episodeCount={siblings.length || undefined}
        onBack={onBack}
        onPreviousEpisode={prevJob ? () => setCurrentKey(prevJob.key) : undefined}
        onNextEpisode={nextJob ? () => setCurrentKey(nextJob.key) : undefined}
        onPlaying={() => { if (record.current) { record.current.playing=true; record.current.ended=false; } }}
        onStopped={() => { flush(); if (record.current) record.current.playing=false; }}
        onEnded={() => {
          const state=record.current;
          if (!state || state.job.key!==currentKey) return;
          state.ended=true; state.dirty=true; state.playing=false; flush();
          if (active && prefs.autoNext && nextJob) setCurrentKey(nextJob.key);
        }}
        onFailure={() => setError("离线缓存播放失败，文件可能已损坏，可返回缓存页重新缓存。")}
        onPosition={(seconds,duration) => {
          const state=record.current;
          if (!state?.playing || state.job.key!==currentKey || !Number.isFinite(seconds)) return;
          state.seconds=seconds;
          state.duration=duration && Number.isFinite(duration) ? duration : undefined;
          state.dirty=true;
          if (Date.now()-state.lastSave>5000) flush();
        }}
        panels={{ episodes: episodesPanel }}
      />
      {saveError && <p role="alert" className="absolute top-16 inset-x-6 text-center text-white bg-black/80">{saveError}</p>}
    </div>
  );
}
