import {useEffect, useRef} from "react";
import {useStore, type Tab} from "../store";
import {isTV} from "../environment";
import {Logo, IHomeF, IGrid, ISearch, IUser, IDownload, ISettings, ICpu} from "../icons";

export function TvNav() {
  const app=useStore();
  const tabs = [["home","首页",IHomeF],["search","搜索",ISearch],["category","分类",IGrid],["profile","我的",IUser]] as const;
  return <nav className="tv-nav" aria-label="电视导航">
    <strong><Logo size={36}/> HGhub</strong>
    {tabs.map(([key,label,Icon])=><button key={key} aria-current={app.tab===key?"page":undefined}
      onClick={()=>{if(app.tab===key) focusContent(); else app.setTab(key);}}><Icon size={24}/>{label}</button>)}
    <div className="tv-spacer"/>
    <button data-tv-route="offline" onClick={()=>app.push({kind:"offline"})}><IDownload size={21}/>缓存</button>
    <button data-tv-route="plugins" onClick={()=>app.push({kind:"plugins"})}><ICpu size={21}/>片源</button>
    <button data-tv-route="settings" onClick={()=>app.push({kind:"settings"})}><ISettings size={21}/>设置</button>
  </nav>;
}

const controls='button,a[href],summary,input,textarea,select,[tabindex="0"],[role="button"]';
const layers='dialog[open],[aria-modal=true],[data-sheet],.library-card-menu[open],.tv-modal';
const rail='.tv-nav';
function visible(el:HTMLElement){
  return el.isConnected && !el.closest('[hidden],[inert],.invisible,[aria-hidden=true],dialog:not([open])')
    && !el.matches(':disabled') && !!el.getClientRects().length && getComputedStyle(el).visibility==="visible";
}
function layer(){
  const windows=Array.from(document.querySelectorAll<HTMLElement>(layers)).filter(visible);
  return windows.find(el=>el.matches('dialog[role=alertdialog]')) || windows[windows.length-1] || document.body;
}
function items(root:HTMLElement){
  return Array.from(root.querySelectorAll<HTMLElement>(controls)).filter(el=>
    el.tabIndex>=0 && !el.closest(rail) && visible(el));
}
function focus(el?:HTMLElement|null){
  if(!el)return;
  el.focus({preventScroll:true});
  el.scrollIntoView({block:"nearest",inline:"nearest"});
  if(el.matches(".legacy-row-card"))el.closest(".hpp-category-preview")?.scrollIntoView({block:"nearest"});
  if(el.matches(".hpp-library-cover"))el.closest("article")?.scrollIntoView({block:"nearest"});
}
function sidebar(){
  const selected=document.querySelector<HTMLElement>(".tv-nav [aria-current]");
  if(!selected)return false;
  focus(selected);
  return true;
}
// Category requests complete independently. A later row must not steal
// the initial focus while the first row still has placeholders.
function firstCard(list:HTMLElement[]){
  const heading=list.find(el=>el.matches(".legacy-category-heading"));
  if(heading?.parentElement?.querySelector(".hpp-preview-skeleton"))return;
  return list.find(el=>el.matches(".legacy-row-card,.hpp-media-card,.legacy-search-poster,.hpp-library-cover"));
}

function focusContent(root=layer()){
  const list=items(root);
  const find=(selector:string)=>list.find(el=>el.matches(selector));
  const target=find(".tv-retry") || find(".hg-watch-action,[data-tv-default],.hg-delete-dialog button:not(.danger)")
    || find(".hpp-episodes [aria-pressed=true]") || find(".hpp-episodes button")
    || firstCard(list) || find(".library-menu-popover button,.plugin-select,.offline-play-action")
    || find(".plugin-mobile-import")
    || find(".hpp-library-tabs [aria-pressed=true],.hpp-empty .primary,.tv-search-field,.refined-settings-grid select")
    || find(".legacy-panel-body button,.legacy-panel-body select") || list[0];
  focus(target);
  return target;
}

export function tvBack(){
  const el=document.activeElement as HTMLElement;
  const menu=el.closest<HTMLDetailsElement>("details[open]");
  if(menu){menu.open=false;focus(menu.querySelector("summary"));return true;}
  if(layer()!==document.body)return false;
  if(el.closest(".tv-hud")){focus(el.closest(".tv-playback")?.querySelector(".tv-stage"));return true;}
  return false;
}

export function tvBackToRail(){
  const el=document.activeElement as HTMLElement;
  if(el.closest(rail))return false;
  return sidebar();
}

function sibling(current:HTMLElement,list:HTMLElement[],step:number){
  focus(list[list.indexOf(current)+step]);
}

// Posters stay in their own row. Horizontal movement never picks a diagonally
// adjacent action. Use rendered coordinates because merged results use CSS order.
function move(current:HTMLElement,key:string,root:HTMLElement){
  const horizontal=key==="ArrowRight"||key==="ArrowLeft";
  const step=key==="ArrowRight"||key==="ArrowDown"?1:-1;
  const nav=current.closest(rail);
  if(nav){
    if(!horizontal)sibling(current,Array.from(nav.querySelectorAll("button")),step);
    return;
  }
  if(current.closest(".tv-hud")){
    if(horizontal)sibling(current,items(current.closest<HTMLElement>(".tv-actions")!),step);
    else focus(current.closest(".tv-playback")?.querySelector(".tv-stage"));
    return;
  }
  if(key==="ArrowDown" && current.matches(".search-scope-trigger[aria-expanded=false]")){
    const term=current.closest(".refined-search")?.querySelector<HTMLElement>(".search-history-term");
    if(term){focus(term);return;}
  }
  const library=current.closest<HTMLElement>(".hpp-local-library:not(.tv-managing)");
  if(library && current.matches(".hpp-library-cover")){
    const cards=Array.from(library.querySelectorAll<HTMLElement>(".hpp-library-cover:enabled"));
    const firstTop=cards[0].getBoundingClientRect().top;
    if(key==="ArrowUp" && Math.abs(current.getBoundingClientRect().top-firstTop)<4){
      focus(library.closest(".hpp-library-page")?.querySelector<HTMLElement>(".hpp-library-tabs [aria-pressed=true]"));
      return;
    }
  }
  const shelf=current.closest(".hpp-category-preview");
  if(shelf && current.matches(".legacy-row-card")){
    if(horizontal){
      const cards=Array.from(shelf.querySelectorAll<HTMLElement>(".legacy-row-card"));
      const next=cards[cards.indexOf(current)+step];
      if(next)focus(next);
      else if(step<0)sidebar();
      else focus(shelf.querySelector<HTMLElement>(".legacy-category-heading"));
      return;
    }
    const rows=Array.from(shelf.parentElement!.querySelectorAll<HTMLElement>(".hpp-category-preview"));
    const adjacent=rows[rows.indexOf(shelf as HTMLElement)+step];
    if(adjacent){
      const cards=Array.from(adjacent.querySelectorAll<HTMLElement>(".legacy-row-card"));
      const col=Array.from(shelf.querySelectorAll(".legacy-row-card")).indexOf(current);
      focus(cards[Math.min(col,cards.length-1)]||adjacent.querySelector<HTMLElement>(".legacy-category-heading"));
      return;
    }
    if(step<0)focus(shelf.querySelector<HTMLElement>(".legacy-category-heading"));
    return;
  }
  if(shelf && current.matches(".legacy-category-heading") && (key==="ArrowDown"||key==="ArrowRight")){
    const cards=shelf.querySelectorAll<HTMLElement>(".legacy-row-card");
    focus(cards[key==="ArrowDown"?0:cards.length-1]||shelf.querySelector<HTMLElement>("button:not(.legacy-category-heading)"));
    return;
  }
  if(current.matches(".legacy-category-heading") && key==="ArrowLeft"){
    sidebar();return;
  }
  if(key==="ArrowDown" && current.matches(".hpp-library-tabs button[aria-pressed=true]")){
    const cards=current.closest(".hpp-library-page")?.querySelector<HTMLElement>(".hpp-local-library:not(.tv-managing) .hpp-library-cover:enabled");
    if(cards){focus(cards);return;}
  }
  if(key==="ArrowUp" && current.matches(".hg-watch-action")){
    const ep=root.querySelector<HTMLElement>(".hpp-episodes button[aria-pressed=true]:enabled");
    if(ep){focus(ep);return;}
  }
  const box=current.getBoundingClientRect(), cx=box.left+box.width/2, cy=box.top+box.height/2;
  let best:HTMLElement|undefined,min=Infinity;
  for(const el of items(root)){
    if(el===current||el.contains(current)||current.contains(el)||el.matches(".tv-stage"))continue;
    const r=el.getBoundingClientRect();
    if(!r.width||!r.height)continue;
    const dx=r.left+r.width/2-cx, dy=r.top+r.height/2-cy;
    if(horizontal && (step*dx<3 || Math.min(r.bottom,box.bottom)-Math.max(r.top,box.top)<3))continue;
    if(!horizontal && (step*dy<3 || Math.min(r.bottom,box.bottom)-Math.max(r.top,box.top)>Math.min(r.height,box.height)*.55))continue;
    const score=horizontal ? Math.abs(dx)+Math.abs(dy)*2 : Math.abs(dy)+Math.min(90,Math.abs(dx)*.3)+Math.abs(dx)*.01;
    if(score<min){min=score;best=el;}
  }
  if(best)focus(best);
  else if(key==="ArrowLeft" && root===document.body)sidebar();
  else if(!horizontal){
    for(let p=current.parentElement;p;p=p.parentElement){
      if(p.scrollHeight>p.clientHeight && /(auto|scroll)/.test(getComputedStyle(p).overflowY)){
        p.scrollBy(0,step*p.clientHeight*.7);break;
      }
    }
  }
}

export function useTvFocus(tab:Tab,page:string|undefined,watching:boolean,back:()=>void){
  const last=useRef(new Map<string,HTMLElement>());
  const origin=useRef<string|undefined>(undefined);
  const backRef=useRef(back);backRef.current=back;
  useEffect(()=>{
    if(!isTV)return;
    const id=watching?"watch":page||tab;
    let frame=0,first=true,waitForCards=false;
    let modal=document.body;
    let awaitingPlay=false;
    const refresh=()=>{
      frame=0;
      const root=layer();
      const current=document.activeElement as HTMLElement;
      if(root!==modal){
        modal=root;
        first=false;
        awaitingPlay=false;
        if(root!==document.body){
          const target=focusContent(root);
          awaitingPlay=root.matches(".hg-detail-sheet") && !target?.matches(".hg-watch-action,.hpp-episodes button");
          return;
        }
        const prior=last.current.get(id);
        const stage=prior?.closest(".tv-playback")?.querySelector<HTMLElement>(".tv-stage");
        if(stage&&visible(stage)){focus(stage);return;}
        if(prior&&visible(prior)){focus(prior);return;}
      }
      if(awaitingPlay){
        const play=root.querySelector<HTMLElement>(".hg-watch-action:enabled");
        if(play){awaitingPlay=false;focus(play);return;}
      }
      if(root===document.body && (current.matches(".tv-stage,.tv-primary"))){
        const retry=current.closest(".hg-player-ui")?.querySelector<HTMLElement>(".tv-retry");
        if(retry && visible(retry)){focus(retry);return;}
      }
      if(waitForCards){
        const card=firstCard(items(root));
        if(card){waitForCards=false;focus(card);return;}
      }
      if(!first && current!==document.body && root.contains(current) && visible(current) && current.matches(controls)){
        if(current.matches(".legacy-row-card")){
          const box=current.getBoundingClientRect(),viewport=current.closest(".hpp-scroll")!.getBoundingClientRect();
          if(box.bottom>viewport.bottom || box.top<viewport.top)focus(current);
        }
        return;
      }
      first=false;
      if(!page&&!watching&&origin.current){
        const button=document.querySelector<HTMLElement>('.tv-nav [data-tv-route="'+origin.current+'"]');
        origin.current=undefined;
        if(button){focus(button);return;}
      }
      const saved=last.current.get(id);
      if(saved&&visible(saved)&&root.contains(saved)){focus(saved);return;}
      const target=focusContent(root);
      if(root===document.body && !page && tab==="category" && !target?.matches(".legacy-row-card,.hpp-media-card"))waitForCards=true;
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(refresh);};
    const remember=(e:FocusEvent)=>{
      const el=e.target as HTMLElement;
      if(!el.closest(layers) && !el.closest(rail) && el.matches(controls))last.current.set(id,el);
    };
    const key=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return;
      const el=e.target as HTMLElement;
      const enter=e.key==="Enter"||e.key===" ";
      if(e.key==="Escape"||e.key==="BrowserBack"){
        e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)backRef.current();return;
      }
      if(!e.key.startsWith("Arrow")&&!enter)return;
      waitForCards=false;awaitingPlay=false;
      const root=layer();
      if(root===document.body && (el.matches(".tv-stage") ||
        (el.closest(".tv-hero,.mode-preview .tv-retry") && (e.key==="ArrowDown"||e.key==="ArrowUp"))))return;
      if(el.matches("input:not([type=checkbox]):not([type=radio]),textarea,select")){
        if(enter && el.closest(".legacy-search-form"))waitForCards=true;
        if(enter || (!el.matches("select") && (e.key==="ArrowLeft"||e.key==="ArrowRight")))return;
      }
      e.preventDefault();e.stopImmediatePropagation();
      if(el===document.body||!visible(el)||!root.contains(el)){focusContent(root);return;}
      if(el.closest(rail) && (enter||e.key==="ArrowRight")){
        if(e.repeat)return;
        const prior=last.current.get(id);
        if(el.hasAttribute("aria-current") && prior && visible(prior)){focus(prior);return;}
        origin.current=el.dataset.tvRoute;
        el.click();return;
      }
      if(!enter)move(el,e.key,root);
      else if(!e.repeat && el.matches(controls)){
        el.click();
        if(el.matches(".legacy-category-heading,.category-back-btn,.hpp-category-tree button,.hpp-provider-tabs button,.hpp-library-tabs button:not(.tv-manage),.search-history-term,[aria-label=热门搜索] button,.tv-search-submit")){
          waitForCards=true;schedule();
        }
      }
    };
    const observer=new MutationObserver(schedule);
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["open","inert","hidden","disabled"]});
    window.addEventListener("focus",schedule);
    document.addEventListener("focusin",remember);
    window.addEventListener("keydown",key,true);
    schedule();
    return ()=>{
      cancelAnimationFrame(frame);observer.disconnect();
      window.removeEventListener("focus",schedule);
      document.removeEventListener("focusin",remember);
      window.removeEventListener("keydown",key,true);
      if(page || watching)last.current.delete(id);
    };
  },[tab,page,watching]);
}
