import {useEffect,useState,useRef} from "react";
import {fmtTime} from "../format";
import {IPlayF,IPauseF,IList,IVol,IVolMute,IHeart,IHeartF} from "../icons";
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
    timer.current=window.setTimeout(()=>{
      if(document.activeElement===stage.current && !current.current.paused)setVisible(false);
    },3600);
  };
  useEffect(()=>{
    if(!p.active)return;
    wake();
    const key=(e:KeyboardEvent)=>{
      if(e.defaultPrevented || e.isComposing || document.querySelector('dialog[open],[aria-modal=true]'))return;
      const v=current.current;
      const mediaKey=e.key.startsWith("Media")||e.key==="PageDown"||e.key==="PageUp";
      if(!mediaKey && (v.preview||document.activeElement!==stage.current))return;
      const skip=(seconds:number)=>{ if(v.duration>0)v.seek(Math.max(0,Math.min(v.duration-.1,v.time+seconds))); };
      switch(e.key){
        case "Enter": case " ": case "MediaPlayPause": if(!e.repeat)v.toggle();break;
        case "MediaPlay": if(v.paused)v.toggle();break;
        case "MediaPause": if(!v.paused)v.toggle();break;
        case "ArrowLeft":case "MediaRewind": skip(-10);break;
        case "ArrowRight":case "MediaFastForward": skip(10);break;
        case "PageDown":case "MediaTrackNext": if(!e.repeat)v.go(1);break;
        case "PageUp":case "MediaTrackPrevious": if(!e.repeat)v.go(-1);break;
        case "ArrowUp":case "ArrowDown":
          controls.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();break;
        default:return;
      }
      e.preventDefault();e.stopImmediatePropagation();wake();
    };
    window.addEventListener("keydown",key,true);
    return ()=>{window.clearTimeout(timer.current);window.removeEventListener("keydown",key,true);};
  },[p.active,p.preview,p.paused]);
  const mute=<button onClick={p.mute}>{p.muted?<IVolMute size={21}/>:<IVol size={21}/>}{p.muted?"取消静音":"静音"}</button>;
  const favorite=p.onFavorite&&<button onClick={p.onFavorite}>{p.favorite?<IHeartF size={20}/>:<IHeart size={20}/>}{p.favorite?"已收藏":"收藏"}</button>;
  if(p.preview)return <div className="tv-hero">
    <div className="tv-meta"><span>{p.author}</span>{p.previewBadge}{p.episodeCount ? <span>共 {p.episodeCount} 集</span>:null}{!!p.score&&<b>{p.score.toFixed(1)} 分</b>}</div>
    <h1>{p.title}</h1>
    {p.description&&<p>{p.description}</p>}
    <div className="tv-actions">
      <button className="tv-primary" data-tv-default onClick={p.onWatchFull||p.showDetails}><IPlayF size={22}/>观看正片</button>
      <button onClick={p.showDetails}><IList size={21}/>详情</button>
      {favorite}{mute}
      <span className="tv-spacer"/>
      {p.onPrevious&&<button onClick={()=>p.go(-1)}>上一部</button>}
      {p.onNext&&<button onClick={()=>p.go(1)}>换一部</button>}
    </div>
  </div>;
  return <div className={"tv-playback"+(visible||p.paused?"":" quiet")}>
    <button className="tv-stage" ref={stage} data-tv-default aria-label={p.paused?"播放":"暂停"} onFocus={wake} onClick={p.toggle}/>
    <div className="tv-hud">
      <h2>{p.title} <small>{p.episodeLabel}</small></h2>
      <div className="tv-progress">{p.paused?<IPlayF size={24}/>:<IPauseF size={24}/>}{fmtTime(p.time)}
        <div><i style={{width:(p.duration?Math.min(100,p.time/p.duration*100):0)+"%"}}/></div>{fmtTime(p.duration)}
      </div>
      <div ref={controls} className="tv-actions" onFocus={()=>setVisible(true)}>
        {p.episodes&&<button onClick={p.episodes}><IList size={20}/>选集</button>}
        {p.onPreviousEpisode&&<button onClick={()=>p.go(-1)}>上一集</button>}
        {p.onNextEpisode&&<button onClick={()=>p.go(1)}>下一集</button>}
        {mute}{favorite}<button onClick={p.options}>更多</button>
        <span className="tv-spacer"/><small>左右快进退 · 确认{p.paused?"播放":"暂停"}</small>
      </div>
    </div>
  </div>;
}
