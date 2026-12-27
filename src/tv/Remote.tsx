import {useEffect, useRef} from "react";
import {useStore, type Tab} from "../store";
import {isTV} from "../environment";
import {Logo, IHomeF, IGrid, ISearch, IUser, IDownload, ISettings, ICpu} from "../icons";

export function TvNav() {
  const app=useStore();
  const tabs = [["home","首页",IHomeF],["category","分类",IGrid],["search","搜索",ISearch],["profile","我的",IUser]] as const;
  return <nav className={"tv-nav"+(app.tab==="home"?" over-video":"")} aria-label="电视导航">
    <strong><Logo size={36}/> HGhub</strong>
    {tabs.map(([key,label,Icon])=><button key={key} aria-current={app.tab===key?"page":undefined}
      onClick={()=>{app.setTab(key); if(app.tab===key) focusContent();}}><Icon size={22}/>{label}</button>)}
    <div className="tv-spacer"/>
    <button onClick={()=>app.push({kind:"offline"})}><IDownload size={20}/>缓存</button>
    <button onClick={()=>app.push({kind:"plugins"})}><ICpu size={20}/>片源</button>
    <button onClick={()=>app.push({kind:"settings"})}><ISettings size={20}/>设置</button>
  </nav>;
}

const selectors='button:not(:disabled),a[href],summary,input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"],[role="button"]';
function visible(el:HTMLElement){
  if(!el.isConnected || el.matches(":disabled") || el.closest('[hidden],[inert],.invisible,[aria-hidden=true]') || !el.getClientRects().length) return false;
  const css=getComputedStyle(el);
  return css.visibility!=="hidden" && css.display!=="none" && css.opacity!=="0";
}
function scope(){
  const layers=Array.from(document.querySelectorAll<HTMLElement>('dialog[open],[role=alertdialog],[aria-modal=true],[data-sheet]')).filter(visible);
  return layers[layers.length-1]||document.body;
}
function items(root:HTMLElement){
  return Array.from(root.querySelectorAll<HTMLElement>(selectors)).filter(el=>visible(el)&&el.tabIndex!==-1);
}
function focus(el:HTMLElement|undefined){
  if(!el)return;
  el.focus({preventScroll:true});
  el.scrollIntoView({block:"nearest",inline:"nearest"});
}
function focusContent(){
  const list=items(scope()).filter(x=>!x.closest('.tv-nav'));
  focus(list.find(x=>x.hasAttribute("data-tv-default")) || list.find(x=>x.matches(".hpp-episodes [aria-pressed=true]")) || list.find(x=>x.matches(".hpp-episodes button,.plugin-mobile-import,.hpp-empty .primary")) || list[0]);
}

function move(key:string){
  const root=scope(), current=document.activeElement as HTMLElement;
  if(!current || current===document.body || !visible(current) || !root.contains(current)){ focusContent(); return; }
  if(current.closest(".tv-hud")&&key==="ArrowUp"){focus(document.querySelector<HTMLElement>(".tv-stage")||undefined);return;}
  const nav=current.closest(".tv-nav");
  if(nav && key==="ArrowDown"){focusContent();return;}
  const horizontal=key==="ArrowRight"||key==="ArrowLeft";
  const sign=(key==="ArrowRight"||key==="ArrowDown")?1:-1;
  const box=current.getBoundingClientRect();
  const x=box.left+box.width/2,y=box.top+box.height/2;
  let best:HTMLElement|undefined, min=Infinity;
  for(const el of items(root)){
    if(el===current || el.contains(current)||current.contains(el)||el.matches(".tv-stage")) continue;
    if(nav && !nav.contains(el))continue;
    const r=el.getBoundingClientRect();
    if(!r.width||!r.height)continue;
    const dx=r.left+r.width/2-x,dy=r.top+r.height/2-y;
    const along=sign*(horizontal?dx:dy),cross=Math.abs(horizontal?dy:dx);
    if(along<4)continue;
    const overlap=horizontal?Math.min(box.bottom,r.bottom)-Math.max(box.top,r.top):Math.min(box.right,r.right)-Math.max(box.left,r.left);
    const score=along+cross*1.45+(overlap<=0?Math.min(240,cross*2):0);
    if(score<min){best=el;min=score;}
  }
  if(best)focus(best);
  else if(key==="ArrowUp" && !nav && root===document.body)focus(document.querySelector<HTMLElement>(".tv-nav [aria-current]")||undefined);
  else if(!horizontal){
    for(let p:HTMLElement|null=current.parentElement;p;p=p.parentElement){
      if(p.scrollHeight>p.clientHeight && /(auto|scroll)/.test(getComputedStyle(p).overflowY)){p.scrollBy(0,sign*p.clientHeight*.7);break;}
    }
  }
}

export function useTvFocus(tab:Tab, page:string|undefined, watching:boolean, back:()=>void){
  const last=useRef(new Map<string,HTMLElement>());
  const backRef=useRef(back);backRef.current=back;
  useEffect(()=>{
    if(!isTV)return;
    const id=watching?"watch":page||tab;
    let frame=0, prior:HTMLElement|null=null;
    let modal:HTMLElement|null=null;
    const refresh=()=>{
      frame=0;
      const root=scope();
      const focused=document.activeElement as HTMLElement;
      if(root!==document.body && root!==modal){
        modal=root;
        prior=last.current.get(id)||null;
        focusContent(); return;
      }
      if(root===document.body && modal){
        modal=null;
        const stage=prior?.closest(".tv-playback")?.querySelector<HTMLElement>(".tv-stage");
        if(stage&&visible(stage)){focus(stage);return;}
        if(prior&&visible(prior)){focus(prior);return;}
      }
      if(focused!==document.body && root.contains(focused) && visible(focused))return;
      const saved=last.current.get(id);
      if(saved&&visible(saved)&&root.contains(saved)) focus(saved);
      else if(root===document.body&&!watching&&!page&&tab!=="home")focus(document.querySelector<HTMLElement>(".tv-nav [aria-current]")||undefined);
      else focusContent();
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(refresh);};
    const remember=(e:FocusEvent)=>{
      const el=e.target as HTMLElement;
      if(!el.closest('dialog,[aria-modal=true],[data-sheet]') && !el.closest('.tv-nav'))last.current.set(id,el);
    };
    const key=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return;
      const el=e.target as HTMLElement;
      if(e.key==="Escape"||e.key==="BrowserBack"){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)backRef.current();return;}
      if(el.matches('textarea,select,input:not([type=checkbox]):not([type=radio])') &&
        !((e.key==="ArrowDown"||e.key==="ArrowUp")&&el instanceof HTMLInputElement))return;
      if(el.closest(".tv-stage")&&scope()===document.body)return;
      if(e.key.startsWith("Arrow")){
        e.preventDefault();e.stopImmediatePropagation();move(e.key);
      } else if(e.key==="Enter"||e.key===" "){
        e.preventDefault();e.stopImmediatePropagation();
        if(!e.repeat){
          if(el.matches(selectors)&&visible(el)&&scope().contains(el))el.click();
          else focusContent();
        }
      }
    };
    const observer=new MutationObserver(schedule);
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["open","inert","hidden","disabled"]});
    window.addEventListener("focus",schedule);
    document.addEventListener("focusin",remember);
    window.addEventListener("keydown",key,true);
    schedule();
    return ()=>{cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener("focus",schedule);document.removeEventListener("focusin",remember);window.removeEventListener("keydown",key,true);if(page)last.current.delete(id);};
  },[tab,page,watching]);
}
