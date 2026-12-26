/** iOS edge swipes belong to navigation, never to the timeline. */
export function isBackEdge(x: number, target: EventTarget | null) {
  return x <= 24 && target instanceof Element &&
    !target.closest("a,button,input,textarea,select,summary,[contenteditable=true],[role=slider],[data-playback-lock-shield],.is-locked,.desktop-controls,.hg-fullscreen-seek,[data-drag-handle]");
}

export function listenForBackSwipe(back: () => void) {
  let start: {x:number; y:number; id:number; time:number} | undefined;
  const clear = () => { start = undefined; };
  const begin = (event: TouchEvent) => {
    clear();
    const t = event.touches[0];
    if (event.touches.length === 1 && isBackEdge(t.clientX, event.target)) {
      start = {x:t.clientX,y:t.clientY,id:t.identifier,time:event.timeStamp};
    }
  };
  const move = (event: TouchEvent) => {
    if (!start) return;
    const t = event.touches[0];
    if (event.touches.length !== 1 || t.identifier !== start.id) return clear();
    const dx = t.clientX - start.x, dy = Math.abs(t.clientY - start.y);
    if (dx < -8 || (dy > 12 && dy > dx)) return clear();
    if (dx > 10 && dx > dy * 1.3 && event.cancelable) event.preventDefault();
  };
  const end = (event: TouchEvent) => {
    const from = start;
    clear();
    const t = event.changedTouches[0];
    if (!from || event.touches.length || t?.identifier !== from.id) return;
    const dx = t.clientX - from.x, dy = Math.abs(t.clientY - from.y);
    const quick = dx > 56 && dx > (event.timeStamp - from.time) * .65;
    if ((dx >= Math.min(108, window.innerWidth * .22) || quick) && dx > dy * 1.6) back();
  };
  document.addEventListener("touchstart",begin,{capture:true,passive:true});
  document.addEventListener("touchmove",move,{capture:true,passive:false});
  document.addEventListener("touchend",end,true);
  document.addEventListener("touchcancel",clear,true);
  return () => {
    document.removeEventListener("touchstart",begin,true);
    document.removeEventListener("touchmove",move,true);
    document.removeEventListener("touchend",end,true);
    document.removeEventListener("touchcancel",clear,true);
  };
}

/** 全局返回拦截：面板等临时层优先消费，未消费则走导航栈。 */
type Handler = () => boolean;

let handler: Handler | null = null;
const layers: { handle: Handler; priority: number }[] = [];

export function registerBackHandler(h: Handler, priority = 0) {
  const entry = { handle: h, priority };
  layers.push(entry);
  return () => { const i = layers.indexOf(entry); if (i >= 0) layers.splice(i, 1); };
}

export function setBackHandler(h: Handler | null) {
  handler = h;
}

/** 返回 true 表示已被消费（不再退栈） */
export function runBack(minPriority = -Infinity): boolean {
  try {
    const top = [...layers].reverse().filter(entry => entry.priority >= minPriority).sort((a, b) => b.priority - a.priority)[0];
    return top?.handle() || (minPriority <= 0 && handler ? handler() : false);
  } catch {
    return false;
  }
}
