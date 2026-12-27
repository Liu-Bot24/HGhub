import {useEffect,useState,useRef} from "react";
import {fmtTime} from "../format";
import {IPlayF,IPauseF,IList,IVol,IVolMute,IHeart,IHeartF,IDownload,IChevronDown,IChevronUp,IInfo,INext,ISettings} from "../icons";
import type {FeedPresentation} from "../components/Feed";

type Props=FeedPresentation & {
  preview:boolean; active:boolean; paused:boolean; muted:boolean; time:number; duration:number;
  toggle:()=>void; mute:()=>void; seek:(t:number)=>void;
  showDetails:()=>void; episodes?:()=>void; options:()=>void; go:(delta:number)=>void;
};
export function TvPlayer(p:Props) {
  const [visible,setVisible]=useState(true);
  const timer=useRef<number|undefined>(undefined);
  const stage=useRef<HTMLButtonElement>(null);
  const controls=useRef<HTMLDivElement>(null);
  const current=useRef(p);current.current=p;
  const wake=()=>{
    setVisible(true);
    window.clearTimeout(timer.current);
    if(current.current.preview)return;
    timer.current=window.setTimeout(()=>{
      if(document.activeElement===stage.current&&!current.current.paused)setVisible(false);
    },3600);
  };
  useEffect(()=>{
    if(!p.active)return;
    wake();
    const key=(e:KeyboardEvent)=>{
      if(e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]'))return;
      const v=current.current;
      const mediaKey=e.key.startsWith("Media")||e.key==="PageDown"||e.key==="PageUp";
      if(v.preview && !mediaKey){
        if(!document.activeElement?.closest(".tv-hero,.mode-preview .tv-retry")||!["ArrowUp","ArrowDown"].includes(e.key))return;
        e.preventDefault();e.stopImmediatePropagation();
        if(!e.repeat)v.go(e.key==="ArrowDown"?1:-1);
        return;
      }
      if(!mediaKey && document.activeElement!==stage.current)return;
      const skip=(seconds:number)=>{if(v.duration>0)v.seek(Math.max(0,Math.min(v.duration-.1,v.time+seconds)));};
      switch(e.key){
        case "Enter": case " ": case "MediaPlayPause": if(!e.repeat)v.toggle();break;
        case "MediaPlay": if(v.paused)v.toggle();break;
        case "MediaPause": if(!v.paused)v.toggle();break;
        case "ArrowLeft":case "MediaRewind": skip(-10);break;
        case "ArrowRight":case "MediaFastForward": skip(10);break;
        case "PageDown":case "MediaTrackNext": if(!e.repeat)v.go(1);break;
        case "PageUp":case "MediaTrackPrevious": if(!e.repeat)v.go(-1);break;
        case "ArrowUp":case "ArrowDown":
          if(!e.repeat){
            if(e.key==="ArrowUp" && v.episodes)v.episodes();
            else controls.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
          }
          break;
        default:return;
      }
      e.preventDefault();e.stopImmediatePropagation();wake();
    };
    window.addEventListener("keydown",key,true);
    return ()=>{window.clearTimeout(timer.current);window.removeEventListener("keydown",key,true);};
  },[p.active,p.preview,p.paused]);
  const mute=<button onClick={p.mute}>{p.muted?<IVolMute size={23}/>:<IVol size={23}/>}{p.muted?"取消静音":"静音"}</button>;
  const favorite=p.onFavorite&&<button aria-pressed={p.favorite} onClick={p.onFavorite}>{p.favorite?<IHeartF size={22}/>:<IHeart size={22}/>}{p.favorite?"已收藏":"收藏"}</button>;
  const progress=<div className="tv-progress"><span>{fmtTime(p.time)}</span><div><i style={{width:(p.duration?Math.min(100,p.time/p.duration*100):0)+"%"}}/></div><span>{fmtTime(p.duration)}</span></div>;
  if(p.preview)return <div className="tv-hero">
    <div className="tv-guide"><b>为你推荐</b><span><IChevronUp size={19}/><IChevronDown size={19}/>上下换片</span></div>
    <section>
      <div className="tv-meta"><span>{p.author}</span>{p.previewBadge}{p.episodeCount ? <span>共 {p.episodeCount} 集</span>:null}{!!p.score&&<b>★ {p.score.toFixed(1)}</b>}</div>
      <h1>{p.title}</h1>
      {p.description&&<p>{p.description}</p>}
    </section>
    <div className="tv-actions">
      <button className="tv-primary" data-tv-default onClick={p.onWatchFull||p.showDetails}><IPlayF size={24}/>观看正片</button>
      <button onClick={p.showDetails}><IInfo size={23}/>详情</button>
      {favorite}
      {p.onCache&&<button onClick={p.onCache}><IDownload size={23}/>缓存</button>}
      {mute}
    </div>
    {progress}
  </div>;
  return <div className={"tv-playback"+(visible||p.paused?"":" quiet")}>
    <button className="tv-stage" ref={stage} data-tv-default aria-label={p.paused?"播放":"暂停"} onFocus={wake} onClick={p.toggle}/>
    <div className="tv-hud">
      <h2>{p.title} <small>{p.episodeLabel}</small></h2>
      <div className="tv-timeline">{p.paused?<IPlayF size={24}/>:<IPauseF size={24}/>}{progress}</div>
      <div className="tv-keys">确认{p.paused?"播放":"暂停"}　← → 快退 / 快进 10 秒　{p.episodes?"↑ 选集　":""}↓ 更多操作</div>
      <div ref={controls} className="tv-actions" onFocus={()=>setVisible(true)}>
        {p.episodes&&<button onClick={p.episodes}><IList size={23}/>选集</button>}
        {p.onPreviousEpisode&&<button onClick={()=>p.go(-1)}>上一集</button>}
        {p.onNextEpisode&&<button onClick={()=>p.go(1)}><INext size={22}/>下一集</button>}
        {favorite}{mute}<button onClick={p.options}><ISettings size={22}/>更多</button>
      </div>
    </div>
  </div>;
}
