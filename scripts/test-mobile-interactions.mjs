import assert from "node:assert/strict";
import { join } from "node:path";

// Real plugin dispatcher, video element, app navigation and touch input. No device data.
export async function testMobileInteractions({browser, dispatch, base, ui, output, report}) {
  const code = `export const meta={id:"fixture.hand",name:"步行练习",version:"1.0.0",protocol:1,allowInsecureHttp:true,defaultHeaders:{"X-Fixture-Token":"local-fixture"}};
  const video={url:${JSON.stringify(base)}+"/clip.mp4",format:"progressive"};
  export default hg=>({
    feed:{list:()=>({items:[{id:"film",entryEpisodeId:"e1",title:"山间小路",episodeCount:3}]})},
    search:{search:({query})=>{
      if(query==="auth") throw new hg.PluginError("AUTH_REQUIRED","请登录测试片源");
      return {items:Array.from({length:32},(_,i)=>({id:"film"+i,title:"林间步道 "+(i+1),episodeCount:3,type:"short"}))};
    }},
    live:{getGroups:()=>[{id:"local",label:"本机"}],listChannels:()=>({items:Array.from({length:32},(_,i)=>({id:"ch"+i,name:"风景 "+i,number:i+1}))}),
      resolve:()=>({streams:[{...video,live:true}]})},
    media:{getDetail:({id})=>({id,title:"山间小路",playlists:[
       {id:"one",label:"本地",episodes:[{id:"e1",index:1},{id:"e2",index:2},{id:"e3",index:3,locked:true,lockReason:"本集暂不可播放"}]},
       {id:"two",label:"备用",episodes:[{id:"x",index:1},{id:"y",index:2}]}]}),
      resolvePlayback:()=>({streams:[video]})}
  });`;
  assert((await dispatch({action:"import",params:{code}})).ok);
  const ipad=process.argv.includes("--ipad");
  const width=ipad?744:402, height=ipad?1133:874;
  const issues=[];
  async function check(name, fn) {
    if(process.env.HG_MOBILE_CHECKS && !process.env.HG_MOBILE_CHECKS.split(",").includes(name)) return;
    const context=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,
      userAgent:ipad?"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1":"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"});
    const page=await context.newPage();
    const cdp=await context.newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});
    page.setDefaultTimeout(4800);
    const button=label=>page.getByRole("button",{name:label,exact:true});
    const tab=label=>page.locator(".hg-tabbar").getByRole("button",{name:label,exact:true}).tap();
    const touch=(type,...points)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:points.map(([x,y],i)=>({x,y,id:i+1}))});
    const drag=async(x,y,dx,dy)=>{
      await touch("touchStart",[x,y]);
      for(let n=1;n<=7;n++){await page.waitForTimeout(23);await touch("touchMove",[x+dx*n/7,y+dy*n/7]);}
      await touch("touchEnd");await page.waitForTimeout(340);
    };
    const video=page.locator(".mode-full video");
    const watch=async()=>{
      await page.locator(".hg-preview-watch").tap();
      await page.waitForFunction(()=>document.querySelector(".mode-full video")?.readyState>=2);
      await video.evaluate(v=>{v.loop=true;v.currentTime=1.1;v.pause();});
      await page.waitForTimeout(380);
    };
    const expand=async()=>{
      await button("全屏").tap();
      await page.setViewportSize({width:height,height:width});
      await page.locator(".hg-fullscreen-controls").waitFor();
    };
    const shot=suffix=>page.screenshot({path:join(output,name+"-"+suffix+".png")});
    page.on("pageerror",e=>issues.push(name+": "+e.message));
    try {
      await page.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.fallback():r.abort());
      await page.route("**/__hpp_test_ipc",async r=>r.fulfill({json:await dispatch(r.request().postDataJSON())}));
      await page.addInitScript(()=>{localStorage.setItem("hpp.preferences",JSON.stringify({autoNext:false})); localStorage.setItem("hpp.theme",JSON.stringify("light"));});
      await page.goto(ui+"tests/plugins.html");
      await page.locator(".hg-preview-watch").waitFor();
      await page.locator(".plat-ios").evaluate((el,pad)=>{el.style.setProperty("--sat",pad?"24px":"59px");el.style.setProperty("--sab",pad?"20px":"34px");},ipad);
      await fn({page,button,tab,watch,video,expand,touch,drag,shot});
      report.passed.push(name);
    } catch(e) {
      issues.push(name+": "+e.message.slice(0,360));
      await shot("failed");
    } finally { await context.close(); }
  }

  await check("explicit-pause",async({page,button,watch,video,expand})=>{
    await watch();await video.evaluate(v=>v.play());await expand();
    await button("暂停").tap();
    await page.waitForTimeout(1450);
    assert(await video.evaluate(v=>v.paused),"rotation restarted a manually paused video");
    await page.locator(".hg-fullscreen-controls").getByRole("button",{name:"播放",exact:true}).tap();
    await page.waitForFunction(()=>!document.querySelector(".mode-full video").paused);
  });
  await check("zoom-pan",async({page,watch,video,touch,drag})=>{
    await watch();
    await touch("touchStart",[158,402],[244,464]);
    for(let i=1;i<=6;i++){await page.waitForTimeout(25);await touch("touchMove",[158-i*10,402-i*6],[244+i*10,464+i*6]);}
    await touch("touchEnd");await page.waitForTimeout(280);
    const sample=()=>video.evaluate(v=>({time:v.currentTime,transform:v.style.transform}));
    const before=await sample();assert.match(before.transform,/scale\(2/);
    await drag(80,354,201,5);
    const after=await sample();
    assert.equal(after.time,before.time,"dragging a zoomed video performed a seek");
    assert.notEqual(after.transform,before.transform,"zoomed frame did not move");
  });
  await check("edge-back",async({page,watch,video,drag})=>{
    await watch();
    const initial=await video.evaluate(v=>v.currentTime);
    await drag(3,335,44,10);
    assert.equal(await video.evaluate(v=>v.currentTime),initial,"short edge drag changed playback");
    await drag(width*.25,height*.41,width*.32,0);
    assert(await video.evaluate(v=>v.currentTime)>initial+.6,"normal horizontal seek stopped working");
    await drag(3,height*.4,width*.62,4);
    await page.locator(".hg-preview-watch").waitFor();
  });
  await check("overlay-rotation",async({page,watch,video,expand,button})=>{
    await watch();await expand();
    await button("离线缓存").tap();
    await page.getByRole("dialog",{name:"离线缓存"}).waitFor();
    await page.waitForTimeout(310);
    const turns=()=>page.evaluate(()=>window.__HPP_TEST_WINDOW_COMMANDS__.filter(c=>c.startsWith("orientation:")));
    assert.deepEqual(await turns(),["orientation:true"],"opening cache requested portrait");
    await button("关闭离线缓存").tap();
    await page.waitForTimeout(340);
    assert(await video.evaluate(v=>v.paused),"closing the overlay started playback");
    assert.equal(await page.locator(".fs-immersive").count(),1);
    assert(await button("取消静音").isVisible());
    await button("取消静音").tap();
    assert(!await video.evaluate(v=>v.muted));
  });
  await check("tab-retention",async({page,tab})=>{
    await tab("搜索");
    const field=page.locator('input[aria-label="搜索所有插件"]');
    await field.fill("林间");await field.press("Enter");
    const hits=page.locator(".legacy-search-poster");
    await hits.first().waitFor();
    const list=page.locator(".refined-search-scroll");
    await list.evaluate(e=>e.scrollTop=624);await page.waitForTimeout(250);
    const state=async()=>[await field.inputValue(),await hits.count(),await list.evaluate(e=>e.scrollTop)];
    const before=await state();assert.deepEqual(before,["林间",32,624]);
    await tab("我的");await tab("搜索");await page.waitForTimeout(310);
    assert.deepEqual(await state(),before,"search and position lost on tab switch");
  });
  await check("auth-navigation",async({page,tab})=>{
    await tab("搜索");
    const field=page.locator('input[aria-label="搜索所有插件"]');
    await field.fill("auth");await field.press("Enter");
    await page.locator(".hpp-global-auth").waitFor();
    const covered=await page.locator(".hg-tabbar button").evaluateAll(nodes=>nodes.filter(n=>{
      const r=n.getBoundingClientRect();
      return !n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    }).map(n=>n.textContent));
    assert.deepEqual(covered,[]);
  });
  await check("inline-scroll",async({page,tab,drag})=>{
    await tab("分类");
    await page.getByRole("button",{name:/直播 · 步行练习/}).tap();
    await page.locator(".hpp-channel").first().tap();
    await page.waitForFunction(()=>document.querySelector(".legacy-inline-player video")?.readyState>=2);
    const box=page.locator(".legacy-inline-player"), b=await box.boundingBox();
    await drag(95,b.y+b.height*.52,0,-113);
    assert(await box.evaluate(el=>el.closest(".hpp-scroll").scrollTop)>30,"inline player consumed vertical scroll");
  });
  await check("playlist-choice",async({page,button})=>{
    await button("作品详情").first().tap();
    await page.locator(".hpp-playlists button").last().tap();
    assert.equal(await page.locator(".hpp-playlists button[aria-pressed=true]").first().textContent(),"备用");
    assert.equal(await page.locator(".hg-detail-error").count(),0,"ordinary selection rendered as load error");
  });
  await check("drawer-and-lock",async({page,button,watch,video,drag})=>{
    await watch();
    const original=await video.evaluate(v=>v.currentTime);
    await button("锁定播放控制").tap();
    await page.locator("[data-playback-unlock]").waitFor();
    await drag(3,316,190,3);
    await page.waitForTimeout(500);
    await page.locator("[data-playback-unlock]").waitFor();
    await button("解锁播放控制").tap();
    await page.locator("[data-playback-unlock]").waitFor({state:"detached",timeout:1200});
    assert.equal(await video.evaluate(v=>v.currentTime),original);
    await button("选集").tap();
    const dialog=page.getByRole("dialog",{name:"播放面板"});
    await dialog.waitFor();await page.waitForTimeout(360);
    const top=(await dialog.boundingBox()).y-10;
    await drag(width/2,top,1,27);
    assert(await dialog.isVisible(),"short pull dismissed panel");
    await drag(width/2,top,1,202);
    assert(!await dialog.isVisible(),"pulling the handle did not dismiss episodes");
    assert.equal(await video.evaluate(v=>v.currentTime),original);
    await page.waitForTimeout(550);
    await button("更多").tap();
    await page.locator(".hg-more-shortcuts").getByRole("button",{name:"作品详情",exact:true}).tap();
    await page.locator(".hg-detail-heading").waitFor();
    await page.waitForTimeout(350);
    const handle=await page.locator(".hg-sheet-handle").boundingBox();
    await drag(width/2,handle.y+2,0,208);
    assert(!await page.locator(".hg-detail-sheet").isVisible(),"detail did not close");
  });
  await check("library-delete", async({page,watch,tab,button})=>{
    await watch();
    await page.locator(".mode-full video").evaluate(v=>v.play());
    await page.waitForTimeout(560);
    await button("返回").tap();
    await tab("我的");
    await button("历史").tap();
    const card=page.locator(".library-history article").first();
    await card.waitFor();
    const title=await card.locator("h3").textContent();
    const remove=async()=>{
      await card.locator("summary").tap();
      await button("删除此条历史").tap();
      await page.getByRole("alertdialog").waitFor({timeout:1400});
    };
    await remove();
    await button("取消").tap();
    assert.equal(await card.locator("h3").textContent(),title);
    await remove();
    await button("删除记录").tap();
    await page.waitForFunction(text=>![...document.querySelectorAll(".library-history h3")].some(el=>el.textContent===text),title);
  });
  await check("clean-screen",async({page,tab,shot})=>{
    const box=()=>page.locator(".mode-preview video").boundingBox();
    for(const viewport of [{width,height},...(ipad?[{width:height,height:width}]:[])]){
      await page.setViewportSize(viewport);
      const nav=page.locator(".hg-tabbar"), footer=page.locator(".hg-preview-footer");
      const bar=await nav.boundingBox(), controls=await footer.boundingBox();
      assert.equal(controls.y+controls.height,bar.y,"preview controls must meet the navigation bar");
      const initial=await box();
      await page.touchscreen.tap(121,351);await page.waitForTimeout(360);
      assert.equal(await nav.count(),0);
      assert.deepEqual(await box(),initial,"clean screen moved the video");
      await shot(String(viewport.width));
      assert.equal(initial.y+initial.height,viewport.height,"clean screen left a strip below the video");
      assert(await page.evaluate(()=>!!document.elementFromPoint(innerWidth/2,innerHeight-2)?.closest(".mode-preview")));
      await page.touchscreen.tap(viewport.width/2,viewport.height-32);
      await nav.waitFor();
    }
    await page.setViewportSize({width,height});
    await tab("我的");
    assert(await page.locator(".library-filter").isVisible());
    await page.locator(".library-plugin-entry").first().tap();
    assert(await page.locator(".refined-plugin-filter").isVisible());
    await page.locator(".plugin-select").first().tap();
    await page.getByRole("button",{name:"导入插件",exact:true}).first().tap();
    await page.locator(".hpp-header button[aria-label=返回]").first().tap();
    assert(await page.locator(".refined-plugin-detail").isVisible());
  });
  await check("cache-confirm",async({page,button,tab})=>{
    await page.evaluate(()=>{
      const bridge=window.__TAURI_INTERNALS__,real=bridge.invoke;
      const job={key:"cached",pluginId:"fixture.hand",mediaId:"demo",title:"云杉",episodeLabel:"第 1 集",pluginName:"练习",status:"ready",completed:1,total:1,bytes:3000};
      const jobs=[job,{...job,key:"stopped",status:"interrupted",title:"轻风"},{...job,key:"cancelled",status:"cancelled",title:"手动取消"}];
      window.events=[];
      bridge.invoke=async(cmd,args)=>{
        if(cmd==="offline_list")return {items:structuredClone(jobs),used:3000,limit:100000};
        if(cmd==="offline_remove"){window.events.push("delete:"+args.key);jobs.splice(jobs.findIndex(j=>j.key===args.key),1);return;}
        if(cmd==="offline_retry"){window.events.push("retry:"+args.key);jobs.find(j=>j.key===args.key).status="queued";return;}
        return real(cmd,args);
      };
    });
    await tab("我的");
    await page.locator(".library-plugin-entry").filter({hasText:"离线缓存"}).tap();
    const ready=page.locator(".offline-job-grid article").filter({hasText:"云杉"});
    const remove=()=>ready.getByRole("button",{name:"删除缓存"}).tap();
    await remove();
    const dialog=page.getByRole("alertdialog");
    await dialog.waitFor({timeout:1400});
    assert((await dialog.innerText()).includes("云杉"));
    await button("取消").tap();
    assert.deepEqual(await page.evaluate(()=>window.events),[]);
    await remove();
    await dialog.getByRole("button",{name:"确认删除"}).tap();
    await ready.waitFor({state:"detached"});
    await page.getByRole("button",{name:/重新排队.*1/}).tap();
    await page.getByText(/等待缓存/).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.events),["delete:cached","retry:stopped"]);
  });
  await check("uncommitted-playlist", async({page,watch,button,drag})=>{
    await watch();
    await button("选集").tap();
    const lists=page.locator(".hpp-playlists");
    await lists.getByText("备用",{exact:true}).tap();
    const selected=lists.locator('[aria-pressed="true"]'), other=lists.locator('[aria-pressed="false"]');
    const color=node=>node.evaluate(b=>getComputedStyle(b).backgroundColor);
    const contrast=(await color(selected))!==(await color(other));
    await button("关闭面板").tap();await page.waitForTimeout(410);
    const heading=page.locator(".hg-watch-title");
    assert.match(await heading.innerText(),/第 1 集/);
    await drag(95,601,1,-284);
    await page.waitForTimeout(490);
    assert.match(await heading.innerText(),/第 2 集/,"previewing another playlist disrupted playback");
    assert(contrast,"selected playlist has no visual state");
    await drag(95,601,1,-284);
    await page.getByText("本集暂不可播放",{exact:true}).waitFor({timeout:1500});
    assert.match(await heading.innerText(),/第 2 集/);
  });
  await check("slow-cover-selection",async({page})=>{
    const choice=await page.evaluate(async()=>{
      const {pickCustomCoverFile}=await import("/src/plugins/customCovers.ts");
      const original=HTMLInputElement.prototype.click;
      let picker;
      HTMLInputElement.prototype.click=function(){ picker=this; };
      const value=pickCustomCoverFile();
      HTMLInputElement.prototype.click=original;
      window.dispatchEvent(new Event("focus"));
      await new Promise(resolve=>setTimeout(resolve,1150));
      const transfer=new DataTransfer();
      transfer.items.add(new File(["fixture"],"sample.png",{type:"image/png"}));
      picker.files=transfer.files;
      picker.dispatchEvent(new Event("change"));
      return {value:(await value)?.name,detached:!picker.isConnected};
    });
    assert.deepEqual(choice,{value:"sample.png",detached:true},"returning focus discarded a delayed photo");
  });
  await check("playlist-commit",async({page,button,watch,drag})=>{
    await watch();
    await button("选集").tap();
    await page.locator(".hpp-playlists").getByText("备用",{exact:true}).tap();
    await page.locator(".hg-episode-picker .hpp-episodes button").nth(1).tap();
    await page.waitForFunction(()=>document.querySelector(".hg-watch-title")?.innerText.includes("第 2 集 / 共 2 集"));
    await page.locator(".hg-player-sheet").waitFor({state:"detached",timeout:1200});
    await page.waitForTimeout(460);
    await drag(98,388,0,200);
    await page.waitForFunction(()=>document.querySelector(".hg-watch-title")?.innerText.includes("第 1 集 / 共 2 集"));
  });
  await check("overlay-play-and-cancel",async({page,button,watch,video,expand,touch})=>{
    await watch();
    await video.evaluate(v=>v.play());await expand();
    await button("离线缓存").tap();
    await page.waitForFunction(()=>document.querySelector(".mode-full video").paused);
    await button("关闭离线缓存").tap();
    await page.waitForFunction(()=>!document.querySelector(".mode-full video").paused);
    await button("暂停").tap();
    await page.waitForTimeout(250);
    const t=await video.evaluate(v=>v.currentTime);
    await touch("touchStart",[4,143]);
    await touch("touchMove",[250,144]);
    await touch("touchCancel");
    await page.waitForTimeout(300);
    assert(await page.locator(".fs-immersive").isVisible());
    assert.equal(await video.evaluate(v=>v.currentTime),t);
  });
  assert.deepEqual(issues,[]);
}
