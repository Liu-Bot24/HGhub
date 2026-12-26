import { WatchBadge, useObserveWatchCounts, useWorkWatchStatus } from "./WatchBadge";
import type { WatchStatus } from "./watchStatus";
import { IPlayF } from "../icons";
import { useEffect, useState } from "react";
import type { ImageRef, MediaItem } from "./protocol";
import { assetGeneration, ensureAssetUrls, peekAssetUrl, subscribeAssetPool } from "./assetPool";
import SafePosterImg from "./SafePosterImg";

export function useAssetUrls(pluginId: string, assets: ImageRef[]) {
  const [, setTick] = useState(0);
  useEffect(() => subscribeAssetPool(() => setTick(v => v + 1)), []);
  const encoded = JSON.stringify(assets);
  useEffect(() => {
    if (!pluginId || !assets.length) return;
    void ensureAssetUrls(pluginId, assets);
  }, [pluginId, encoded, assetGeneration()]);
  return assets.map(asset => peekAssetUrl(pluginId, asset) || "");
}
const TYPE_LABELS: Record<string, string> = {
  short: "短剧", movie: "电影", series: "剧集", anime: "动漫",
  variety: "综艺", documentary: "纪录片", live: "直播", other: "",
};

export default function MediaCards({ pluginId, items, open, landscape=false }: {pluginId:string;items:MediaItem[];open:(item:MediaItem)=>void;landscape?:boolean}) {
  const watchStatus = useWorkWatchStatus();
  useObserveWatchCounts(items.map(item => ({ pluginId, item })));
  const assets=items.flatMap(i=>(landscape?i.backdrop||i.cover:i.cover)?[landscape?i.backdrop||i.cover!:i.cover!]:[]);
  const urls=useAssetUrls(pluginId,assets);let n=0;
  const seenIds=new Map<string,number>();
  return <div className={`hpp-cards ${landscape?"hpp-landscape":""}`}>{items.map(item=>{
    const cover=(landscape?item.backdrop||item.cover:item.cover)?urls[n++]:undefined;
    const typeLabel = item.type ? (TYPE_LABELS[item.type] ?? item.type) : "";
    const dup = seenIds.get(item.id) ?? 0;
    seenIds.set(item.id, dup + 1);
    const key = dup ? `${item.id}#${dup}` : item.id;
    return <button className="hpp-media-card" key={key} onClick={()=>open(item)}><div className="hpp-poster"><SafePosterImg pluginId={pluginId} mediaId={item.id} src={cover} title={item.title}/>{item.badge&&<small>{item.badge}</small>}<WatchBadge status={watchStatus(pluginId, item)}/></div><strong>{item.title}</strong><p>{[item.year,typeLabel,item.episodeCount?`${item.episodeCount} 集`:null].filter(Boolean).join(" · ")}</p></button>;
  })}</div>;
}

export function RowCard({ v, pluginId, onOpen, cover, status }: { v: MediaItem; pluginId?: string; onOpen: () => void; cover?: string; status?: WatchStatus }) {
  const badge = v.badge || (v.status === "finished" ? "完结" : v.episodeCount ? `${v.episodeCount}集` : TYPE_LABELS[v.type || "other"]);
  return (
    <button onClick={onOpen} className="legacy-row-card w-[104px] shrink-0 text-left snap-start pressable group">
      <div className="relative w-full rounded-(--r-sm) overflow-hidden bg-s1 elev-1" style={{ paddingTop: "133%" }}>
        <SafePosterImg pluginId={pluginId} mediaId={v.id} src={cover} title={v.title} className="absolute inset-0 w-full h-full object-cover" fallbackClassName="absolute inset-0 grid place-items-center text-mut text-xl font-semibold"/>
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/75 to-transparent" />
        {badge && <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md text-[8.5px] font-bold brand-grad">
          {badge}
        </span>}
        <WatchBadge status={status}/>
        {v.stats?.plays !== undefined && <span className="absolute bottom-1.5 right-1.5 flex items-center gap-0.5 text-[9px] font-semibold text-white/90 tsh"><IPlayF size={9} />{v.stats.plays}</span>}
      </div>
      <div className="mt-1.5 text-[11.5px] font-medium text-on clamp-1 leading-tight">{v.title}</div>
      <div className="text-[10px] text-mut clamp-1 mt-0.5">{v.tags?.slice(0, 2).join(" · ")}</div>
    </button>
  );
}


export function MediaRow({ pluginId, items, open }: { pluginId: string; items: MediaItem[]; open: (item: MediaItem) => void }) {
  const urls = useAssetUrls(pluginId, items.flatMap(item => item.cover ? [item.cover] : []));
  const watchStatus = useWorkWatchStatus();
  useObserveWatchCounts(items.map(item => ({ pluginId, item })));
  let index = 0;
  return <>{items.map(item => <RowCard key={item.id} v={item} pluginId={pluginId} status={watchStatus(pluginId, item)}
    cover={item.cover ? urls[index++] : undefined} onOpen={() => open(item)}/>)}</>;
}
