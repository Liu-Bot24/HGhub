import assert from "node:assert/strict";
import {join} from "node:path";
export async function testTelevision({browser,dispatch,base,ui,report,output}) {
  const code=`export const meta={id:"fixture.tv",name:"云端放映厅",protocol:1,version:"1.0.0",allowInsecureHttp:true,defaultHeaders:{"X-Fixture-Token":"local-fixture"}};
    const entry=id=>({id,title:id==="a"?"雪岭日出":"海滨日落",episodeCount:18,description:"跟随相机，看清晨的阳光越过山脊。"});
    const entries=id=>Array.from({length:24},(_,i)=>({id:id+i,title:"风景 "+id+" "+i}));
    export default ()=>({
      feed:{list:()=>({items:["a","b"].map(id=>({...entry(id),entryEpisodeId:"one"}))})},
      catalog:{getCategories:()=>[{id:"rain",label:"自然"},{id:"snow",label:"山川"},{id:"lake",label:"河流"}],getFilters:()=>({filters:[],sorts:[]}),list:({categoryId})=>({items:entries(categoryId)})},
      search:{trending:()=>["山川","自然"],search:({cursor})=>({items:entries(cursor?"shore":"lake"),next:cursor?null:"second"})},
      media:{getDetail:({id})=>({...entry(id),playlists:[{id:"p",episodes:Array.from({length:18},(_,i)=>({id:i?"e"+i:"one",index:i+1,label:"第"+(i+1)+"集"}))}]}),
        resolvePlayback:()=>({streams:[{url:${JSON.stringify(base)}+"/clip.mp4",format:"progressive"}]})}
    });`;
  const source=await dispatch({action:"import",params:{code}});assert(source.ok && source.value.status==="ready",JSON.stringify(source.value?.error));
  const context=await browser.newContext({viewport:{width:1280,height:720},userAgent:"Mozilla/5.0 (Linux; Android 11; TV) Chrome/83.0.4103.120"});
  const page=await context.newPage(),errors=[];
  page.setDefaultTimeout(4200);
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/__hpp_test_ipc",async r=>{
    const req=r.request().postDataJSON();
    const result=await dispatch(req);
    if(req.params?.method==="catalog.list" && req.params.args.categoryId==="rain")await page.waitForTimeout(420);
    await r.fulfill({json:result});
  });
  const shot=name=>page.screenshot({path:join(output,"tv-"+name+".png")});
  const focused=async()=>page.evaluate(()=>document.activeElement?.outerHTML.slice(0,260));
  const press=async keys=>{
    for(const k of keys){
      await page.keyboard.press(({u:"ArrowUp",d:"ArrowDown",l:"ArrowLeft",r:"ArrowRight",c:"Enter",b:"Escape"})[k]);
      await page.waitForTimeout(k==="b"||k==="c"?330:115);
    }
  };
  const at=selector=>page.locator(selector+":focus").waitFor();
  const title=()=>page.locator(".tv-hero h1").innerText();
  try {
    await page.goto(ui+"tests/plugins.html");
    await at(".tv-primary");
    await page.waitForFunction(()=>document.querySelector("video")?.readyState>=2);
    const first=await title();
    await shot("home");
    await press("d");await page.waitForFunction(t=>document.querySelector(".tv-hero h1")?.textContent!==t,first);
    await at(".tv-primary");
    await page.waitForFunction(()=>document.querySelector("video")?.readyState>=2);
    await press("u");await page.waitForFunction(t=>document.querySelector(".tv-hero h1")?.textContent===t,first);
    await at(".tv-primary");await press("rc");
    await at(".hg-watch-action");await shot("detail");
    await press("b");await at(".tv-actions button:nth-child(2)");
    await press("lc");await at(".tv-stage");
    await page.waitForFunction(()=>!document.querySelector("video").paused);
    await press("c");assert(await page.locator(".mode-full video").evaluate(v=>v.paused));
    await press("r");assert(await page.locator(".mode-full video").evaluate(v=>v.currentTime)>4);
    await press("l");assert(await page.locator(".mode-full video").evaluate(v=>v.currentTime)<1);
    await press("d");await at(".tv-hud button:first-child");await shot("hud");
    await press("b");await at(".tv-stage");
    await press("u");await at(".hpp-episodes button:first-child");
    await press("dr");await at(".hpp-episodes button:nth-child(8)");await shot("episodes");
    await press("c");await at(".tv-stage");
    await press("u");await at(".hpp-episodes button:nth-child(8)[aria-pressed=true]");
    await press("bb");await at(".tv-primary");
    report.passed.push("D-pad preview, detail, playback, seek, controls, episodes and back");
    await press("lddc");await at(".legacy-row-card");
    await at(".hpp-category-preview:first-of-type .legacy-row-card:first-child");
    await shot("category");await press("rrd");
    await at(".hpp-category-preview:nth-of-type(2) .legacy-row-card:nth-child(3)");
    await press("uu");await at(".legacy-category-heading");
    await press("c");await at(".hpp-media-card");
    await press("rrdd");await at(".hpp-media-card:nth-child(13)");
    await shot("catalog");
    await press("c");await at(".tv-stage");await press("b");await at(".hpp-media-card:nth-child(13)");
    await press("b");await at(".legacy-row-card");
    report.passed.push("Category rows, full grid, scroll and return to the same title");
    await press("buc");await at(".tv-search-field");
    await shot("search");await press("dd");await at("[aria-label=热门搜索] button");
    await press("c");await at(".legacy-search-poster");await press("rd");await at(".legacy-search-poster:nth-child(7)");
    await shot("results");await press("c");await at(".tv-stage");
    await press("b");await at(".legacy-search-poster:nth-child(7)");
    await press("ddd");await at(".legacy-search-poster:nth-child(22)");
    await page.locator(".legacy-search-poster:nth-child(25)").waitFor();
    await press("d");await at(".legacy-search-poster:nth-child(27)");
    report.passed.push("Search suggestions, restored position, and paging with arrow keys");
    await press("b");await at(".tv-nav [aria-current]");
    await press("c");await at(".legacy-search-poster:nth-child(27)");
    await press("bddc");await at(".library-history .hpp-library-cover");
    await shot("history");
    await press("r");await at(".library-history article:nth-child(2) .hpp-library-cover");
    await press("lu");await at(".hpp-library-tabs [aria-pressed=true]");
    await press("rc");await at(".hpp-library-tabs [aria-pressed=true]");
    await press("lc");await at(".library-history .hpp-library-cover");await press("c");await at(".tv-stage");await press("b");await at(".library-history .hpp-library-cover");
    await press("bdddc");await at(".legacy-settings select");await shot("settings");
    await press("d");await at(".legacy-settings select");
    await press("b");await at(".tv-nav button:last-child");
    report.passed.push("History and settings using only D-pad, confirm and back");
    await page.reload();await at(".tv-primary");
    await press("ldcdd");await at(".search-history-term");
    await press("u");await at(".tv-history-tools button");
    await press("crc");await at(".hg-delete-dialog button:not(.danger)");
    await press("bb");assert.equal(await page.locator(".search-history-term").count(),1);
    report.passed.push("Prioritize search terms and cancel history removal");
    assert.deepEqual(errors,[]);
  } catch(e){
    console.log("focus",await focused(),errors);
    await shot("failed");throw e;
  } finally {await context.close();}
}
