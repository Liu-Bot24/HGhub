import assert from "node:assert/strict";
import {join} from "node:path";

export async function testTouchSeek({browser, dispatch, base, ui, report, output}) {
  const code = `export const meta = {id:"fixture.seek",name:"本地测试",protocol:1,version:"1.0.0",allowInsecureHttp:true,defaultHeaders:{"X-Fixture-Token":"local-fixture"}};
  export default () => ({
    feed:{list:()=>({items:[{id:"a",entryEpisodeId:"e1",title:"触控测试"}]})},
    media:{getDetail:()=>({id:"a",title:"触控测试",playlists:[{id:"one",episodes:[{id:"e1",index:1},{id:"e2",index:2}]}]}),
      resolvePlayback:()=>({streams:[{url:${JSON.stringify(base)}+"/clip.mp4",format:"progressive"}]})}
  });`;
  assert((await dispatch({action:"import",params:{code}})).ok);
  for (const [device,width,height] of [["ipad",744,1133],["iphone",402,874]]) {
    const context=await browser.newContext({viewport:{width,height},hasTouch:true,isMobile:true,
      userAgent:device==="ipad"?"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1":"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"});
    const page=await context.newPage(), errors=[];
    const cdp=await context.newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>errors.push(e.message));
    await page.route("**/__hpp_test_ipc",async r=>r.fulfill({json:await dispatch(r.request().postDataJSON())}));
    await page.goto(ui+"tests/plugins.html");
    await page.locator(".plat-ios").waitFor();
    const touch=(type,x,y)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:x===undefined?[]:[{x,y,id:1}]});
    const seek=async (mode,selector,track)=>{
      await page.waitForFunction(()=>document.querySelector("video")?.readyState>=2);
      const video=page.locator("video");
      await video.evaluate(v=>v.pause());
      await page.waitForFunction(()=>document.querySelector("video")?.paused);
      const target=page.locator(selector);
      await target.waitFor();
      await page.waitForTimeout(400);
      const box=await target.boundingBox(), line=track?await page.locator(track).boundingBox():box;
      const y=line.y+line.height/2;
      assert(y-box.y>=25 && box.y+box.height-y>=25,JSON.stringify({device,mode,box,line}));
      for(const [offset,fraction] of [[22,.72],[-22,.25]]){
        await touch("touchStart",box.x+box.width*.45,y+offset);
        await touch("touchMove",box.x+box.width*fraction,y-45);
        await touch("touchEnd");
        await page.waitForFunction(f=>{const v=document.querySelector("video");return v.paused && Math.abs(v.currentTime/v.duration-f)<.04;},fraction);
        assert(await target.isVisible());
      }
      const before=await video.evaluate(v=>v.currentTime);
      await touch("touchStart",box.x+box.width*.8,y);
      await touch("touchCancel");
      assert.equal(await video.evaluate(v=>v.currentTime),before);
      await page.screenshot({path:join(output,device+"-"+mode+".png")});
    };
    await seek("preview",".hg-preview-footer input");
    await page.locator(".hg-preview-watch").tap();
    await seek("watch",".hg-mobile-controls .desktop-seek input",".desktop-seek-track");
    await page.getByRole("button",{name:"离线缓存",exact:true}).tap();
    await page.getByRole("button",{name:"关闭离线缓存"}).tap();
    await page.getByRole("button",{name:"全屏",exact:true}).tap();
    await seek("portrait",".hg-fullscreen-seek",".hg-fullscreen-seek > div");
    await page.setViewportSize({width:height,height:width});
    await seek("landscape",".hg-fullscreen-seek",".hg-fullscreen-seek > div");
    await page.getByRole("button",{name:"退出全屏",exact:true}).tap();
    await page.locator(".hg-watch-heading").waitFor();
    assert.deepEqual(errors,[]);
    await context.close();
    report.passed.push(device+" preview, episode, portrait and landscape drag ±22px, off-track release, touch cancellation and adjacent buttons");
  }
}
