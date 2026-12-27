import assert from "node:assert/strict";
import {join} from "node:path";
export async function testTelevision({browser,dispatch,base,ui,report,output}) {
  const code=`export const meta={id:"fixture.tv",name:"云端放映厅",protocol:1,version:"1.0.0",allowInsecureHttp:true,defaultHeaders:{"X-Fixture-Token":"local-fixture"}};
    export default ()=>({
      feed:{list:()=>({items:[{id:"a",entryEpisodeId:"one",title:"雪岭日出",episodeCount:2,description:"跟随相机，看清晨的阳光越过山脊。"},{id:"b",entryEpisodeId:"one",title:"海滨日落"}]})},
      catalog:{getCategories:()=>[{id:"main",label:"自然"}],getFilters:()=>({filters:[],sorts:[]}),list:()=>({items:Array.from({length:24},(_,i)=>({id:"a"+i,title:"风景 "+i}))})},
      search:{search:()=>({items:[{id:"a",title:"雪岭日出"}]})},
      media:{getDetail:({id})=>({id,title:"雪岭日出",playlists:[{id:"p",episodes:[{id:"one",index:1},{id:"two",index:2}]}]}),
        resolvePlayback:()=>({streams:[{url:${JSON.stringify(base)}+"/clip.mp4",format:"progressive"}]})}
    });`;
  const source=await dispatch({action:"import",params:{code}}); assert(source.ok && source.value.status==="ready",JSON.stringify(source.value?.error));
  const context=await browser.newContext({viewport:{width:1280,height:720},userAgent:"Mozilla/5.0 (Linux; Android 11; TV) Chrome/83.0.4103.120"});
  const page=await context.newPage(),errors=[];
  page.setDefaultTimeout(5000);
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/__hpp_test_ipc",async r=>r.fulfill({json:await dispatch(r.request().postDataJSON())}));
  const press=async key=>{await page.keyboard.press(key); await page.waitForTimeout(320)};
  const focused=async()=>page.evaluate(()=>document.activeElement?.textContent?.trim().slice(0,32));
  try {
    await page.goto(ui+"tests/plugins.html");
    await page.locator(".tv-primary:focus").waitFor();
    await page.waitForFunction(()=>document.querySelector("video")?.readyState>=2);
    assert(await page.evaluate(()=>document.querySelector(".tv-nav").getBoundingClientRect().bottom<=document.querySelector(".mode-preview").getBoundingClientRect().top));
    await page.screenshot({path:join(output,"tv-home.png")});
    await press("Enter");
    await page.locator(".tv-stage:focus").waitFor();
    await page.waitForFunction(()=>!document.querySelector("video").paused);
    await press("Enter");
    assert(await page.locator(".mode-full video").evaluate(v=>v.paused));
    await press("ArrowRight");
    const later=await page.locator(".mode-full video").evaluate(v=>v.currentTime);
    assert(later>4);
    await press("ArrowLeft");
    assert(await page.locator(".mode-full video").evaluate(v=>v.currentTime)<1);
    await press("ArrowDown"); assert.equal(await focused(),"选集");
    await press("Enter");
    await page.getByRole("dialog",{name:"播放面板"}).waitFor();
    assert(await page.locator(".hg-player-sheet :focus").count());
    await page.screenshot({path:join(output,"tv-episodes.png")});
    await press("ArrowRight");
    await press("Enter");
    await page.locator(".tv-stage:focus").waitFor();
    await press("ArrowDown"); await press("Enter");
    await page.locator(".hpp-episodes button[aria-pressed=true]:focus").waitFor();
    assert.equal(await page.locator(".hpp-episodes button").nth(1).getAttribute("aria-pressed"),"true");
    await press("Escape");
    await page.locator(".hg-player-sheet").waitFor({state:"detached"});
    await press("Escape"); await page.locator(".tv-primary").waitFor();
    report.passed.push("TV remote playback, pause, seek, episode panel and back");
    await press("ArrowUp");
    await page.locator(".tv-nav :focus").waitFor();
    await press("ArrowRight");assert.equal(await focused(),"分类");
    await press("Enter");await press("ArrowDown");
    assert(!(await page.locator(".tv-nav :focus").count()));
    await page.screenshot({path:join(output,"tv-catalog.png")});
    await press("Escape");await page.locator(".tv-primary").waitFor();
    assert.deepEqual(errors,[]);
    report.passed.push("TV focus and navigation");
  } catch(e){
    console.log("focus",await focused(),errors);
    await page.screenshot({path:join(output,"tv-failed.png")});throw e;
  } finally { await context.close(); }
}
