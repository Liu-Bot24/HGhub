import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export async function testDesktop({page, dispatch, report, clip}) {
  page.setDefaultTimeout(6000);
  const code = `export const meta = {id:"fixture.desktop",name:"桌面测试",protocol:1,version:"1.0.0"};
    export default () => ({
      catalog:{
        getCategories(){return [{id:"one",label:"分类一"}]},
        getFilters(){return {sorts:[{id:"latest",label:"最新"}],filters:[
          {id:"year",label:"年份",options:Array.from({length:25},(_,i)=>({id:String(2026-i),label:String(2026-i)}))},
          {id:"tag:theme",label:"主题",multiple:true,options:[{id:"a",label:"合成"}]}
        ]}},
        list({cursor,filters,sort}){const n=Number(cursor||0);
          if (filters?.year?.[0] === "2026") return {
            items:Array.from({length:24},(_,i)=>({id:"year-"+n+"-"+i,
              title:"latest-2026-"+(n*24+i), tags:[n===1 || n>=4 || i%3===2 ? "隐藏":"合成"]})),
            next:n<12?String(n+1):null
          };
          return {items:[{id:"card"+n,title:(sort||"default")+"-"+(filters?.year?.[0]||"any")+"-"+n,tags:["合成"]}],next:n<20?String(n+1):null}}
      },
      media:{getDetail(){throw new Error("unexpected playback")}, resolvePlayback(){throw new Error("unexpected playback")}}
    });`;
  assert((await dispatch({action:"import",params:{code}})).ok);
  await page.evaluate(()=>{
    localStorage.setItem("hpp.preferences",JSON.stringify({homeAutoPlay:false,autoNext:false}));
    localStorage.setItem("hpp.categoryFilters.v1",JSON.stringify({"fixture.desktop::one":{sort:"latest",values:{year:["2025"]}}}));
    localStorage.setItem("hpp.tagFilters.v1",JSON.stringify({"fixture.desktop":{include:["无匹配"]}}));
  });
  if (process.argv.includes("--production")) {
    const ts = (await import("typescript")).default;
    const fixture = await readFile("tests/plugins.tsx","utf8");
    const bridge = fixture.slice(fixture.indexOf("const openedUrls"),fixture.lastIndexOf("createRoot("));
    await page.addInitScript({content:ts.transpileModule(bridge,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText});
    await page.route("**/assets/*",route=>route.fulfill({path:join("dist/assets",new URL(route.request().url()).pathname.split("/").at(-1))}));
    await page.route("**/tests/plugins.html",route=>route.fulfill({path:"dist/index.html"}));
  }
  await page.reload();
  const button = (name, root=page) => root.getByRole("button",{name,exact:true});
  const rail = page.getByRole("navigation",{name:"主导航"});
  const sideBack = () => page.evaluate(()=>window.dispatchEvent(new MouseEvent("mouseup",{button:3,cancelable:true})));
  await page.evaluate(()=>{
    const api=window.__TAURI_INTERNALS__, invoke=api.invoke;
    window.exits=0;
    const items=[1,2].map(n=>({key:String(n),title:"离线作品",episodeLabel:"离线第"+n+"集",pluginName:"桌面测试",episodeId:"ep"+n,episodeIndex:n,pluginId:"fixture.desktop",mediaId:"work",playlistId:"main",status:"ready",bytes:200}));
    api.invoke=async(cmd,args)=>{
      if(cmd==="plugin:app|exit"){window.exits++;return;}
      if(cmd==="offline_list")return {items,used:400,limit:5000};
      if(cmd==="offline_play")return {job:items.find(i=>i.key===args.key),siblings:items,media:{
        sessionId:"test:"+args.key,version:1,providerId:"offline",format:"progressive",playback:{},url:location.origin+"/test-video-"+args.key+".mp4"
      }};
      return invoke(cmd,args);
    };
  });
  await sideBack();
  assert.equal(await page.evaluate(()=>window.exits),0);
  await button("分类",rail).click();
  await page.locator(".legacy-category-heading").first().click();
  await page.getByText("显示 0 / 5 条",{exact:true}).waitFor();
  await page.waitForTimeout(350);
  assert.equal(await page.locator(".category-tag-summary").innerText(),"显示 0 / 5 条");
  assert.equal(await page.getByLabel("分类排序").inputValue(),"latest");
  await button("加载更多").click();
  await page.getByText("显示 0 / 6 条",{exact:true}).waitFor();
  await button("重置").click();
  await page.getByText("latest-2025-0",{exact:true}).first().waitFor();
  await page.getByLabel("2026",{exact:true}).check();
  await page.getByText("latest-2026-0",{exact:true}).first().waitFor();
  await button("排除").click();
  await page.getByRole("dialog").waitFor();
  await sideBack();
  await page.getByRole("dialog").waitFor({state:"detached"});
  await page.getByLabel("分类排序").waitFor();
  const applyTag=async (mode,tag)=>{
    await button(mode).click();
    const dialog=page.getByRole("dialog");
    await button(tag,dialog).click();
    await button("应用 (1)",dialog).click();
    await dialog.waitFor({state:"detached"});
  };
  const scrollToEnd=async()=>{
    const scroll=page.locator(".hpp-scroll").filter({has:page.locator(".category-tag-summary")});
    assert(await scroll.evaluate(el=>el.scrollHeight>el.clientHeight));
    await scroll.hover();
    await page.mouse.wheel(0,12000);
  };
  await applyTag("排除","隐藏");
  await page.getByText("显示 16 / 24 条",{exact:true}).waitFor();
  await scrollToEnd();
  await page.getByText("显示 32 / 72 条",{exact:true}).waitFor();
  await scrollToEnd();
  await page.getByText("显示 48 / 96 条",{exact:true}).waitFor();
  await scrollToEnd();
  await page.getByText("显示 48 / 192 条",{exact:true}).waitFor();
  await page.waitForTimeout(350);
  assert.equal(await page.locator(".category-tag-summary").innerText(),"显示 48 / 192 条");
  await button("重置").click();
  await applyTag("筛选","合成");
  await page.getByText("显示 48 / 192 条",{exact:true}).waitFor();
  await scrollToEnd();
  await page.getByText("显示 48 / 288 条",{exact:true}).waitFor();
  report.passed.push("Include and exclude filters scroll through gaps without a click and stop after four consecutive nonmatching pages");
  await sideBack();
  await page.locator(".legacy-category-heading").first().waitFor();
  report.passed.push("Desktop back never exits, tag sheet closes before category, dynamic sort and 25 years persist, empty filter stops after four more pages");
  await page.route("**/test-video-*.mp4",route=>{
    const match = route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = Number(match?.[1] || 0), end = Number(match?.[2] || clip.length-1);
    const headers = {"Accept-Ranges":"bytes"};
    if (match) headers["Content-Range"]="bytes "+start+"-"+end+"/"+clip.length;
    return route.fulfill({status:match?206:200,headers,contentType:"video/mp4",body:clip.subarray(start,end+1)});
  });
  await button("离线缓存",rail).click();
  const video=page.locator(".hg-watching video");
  await button("离线播放").first().click();
  await page.waitForFunction(()=>document.querySelector(".hg-watching video")?.currentTime>0.1);
  const saved=page.waitForResponse(r=>r.url().endsWith("/__hpp_test_ipc")&&r.request().postDataJSON().action==="library.progress.set"&&r.request().postDataJSON().params.positionSec>=2);
  await video.evaluate(v=>{v.currentTime=2;v.pause();});
  assert.equal(await video.evaluate(v=>Math.floor(v.currentTime)),2);
  await saved;
  await button("返回").click();
  await button("离线播放").first().click();
  await page.waitForFunction(()=>document.querySelector(".hg-watching video")?.readyState>=2);
  assert((await video.evaluate(v=>v.currentTime))>=2);
  await video.evaluate(v=>{v.currentTime=v.duration-.4;});
  await page.waitForFunction(()=>document.querySelector(".hg-watching video")?.ended);
  assert.match(await video.getAttribute("src"),/video-1/);
  await button("更多").click();
  assert.equal(await button("作品详情").count(),0);
  await page.keyboard.press("Escape");
  await button("下一集",page.locator(".desktop-controls")).click();
  await page.waitForFunction(()=>document.querySelector(".hg-watching video")?.src.endsWith("video-2.mp4"));
  await button("返回").click();
  await button("我的",rail).click();
  await page.getByRole("navigation",{name:"片库分栏"}).getByRole("button",{name:/^历史/}).click();
  await button("继续观看").first().click({button:"right"});
  await button("查看作品详情").waitFor();
  await page.keyboard.press("Escape");
  for (const [width,height] of [[900,620],[2560,1440],[3840,2160]]) {
    await page.setViewportSize({width,height});
    await button("继续观看").first().click({button:"right"});
    const menu = page.locator(".library-card-menu[open] .library-menu-popover");
    await menu.waitFor();
    // A reopened menu can still have coordinates from the previous viewport until its toggle event.
    await page.waitForFunction(()=>{
      const menu=document.querySelector(".library-card-menu[open] .library-menu-popover");
      if (!menu?.style.left) return false;
      const rect=menu.getBoundingClientRect();
      return rect.left>=0 && rect.top>=0 && rect.right<=innerWidth+1 && rect.bottom<=innerHeight+1;
    });
    const box=await menu.boundingBox();
    assert(box.x>=0 && box.y>=0 && box.x+box.width<=width+1 && box.y+box.height<=height+1, JSON.stringify({width,box}));
    await page.keyboard.press("Escape");
    assert(await page.locator(".library-control-bar").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  report.passed.push("Library menus and toolbar fit the minimum desktop size, 1440p and 4K");
  await button("选择历史").click();
  await page.locator(".hpp-library-cover").first().click();
  assert(await page.getByRole("checkbox",{name:/选择历史/}).isChecked());
  await page.keyboard.press("Escape");
  await button("选择历史").waitFor();
  report.passed.push("Offline progress and replay with real local library and synthetic queue, no unwanted auto-next, manual switching, library right click and selection");
}
