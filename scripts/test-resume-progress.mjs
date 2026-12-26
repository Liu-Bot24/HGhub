import assert from "node:assert/strict";

export async function testResumeProgress({ page, dispatch, base, report }) {
  // The second work keeps its entry episode in a later playlist, as multi-list sources do.
  const code = `export const meta = {id:"fixture.resume",name:"续播测试源",version:"1.0.0",protocol:1,allowInsecureHttp:true,defaultHeaders:{"X-Fixture-Token":"local-fixture"}};
    export default () => ({
      feed:{list:()=>({items:[
        {id:"single",title:"续播测试剧",type:"series",episodeCount:2,entryEpisodeId:"ep1"},
        {id:"lists",title:"多列表测试剧",type:"series",episodeCount:2,entryEpisodeId:"later"}
      ],next:null})},
      media:{
        getDetail({id}){return id==="lists"
          ?{id,title:"多列表测试剧",playlists:[{id:"main",episodes:[{id:"first",index:1,label:"首列表分集"}]},{id:"other",episodes:[{id:"later",index:1,label:"次列表分集"}]}]}
          :{id,title:"续播测试剧",playlists:[{id:"main",episodes:[{id:"ep1",index:1,label:"第1集"},{id:"ep2",index:2,label:"第2集"}]}]};},
        resolvePlayback:()=>({streams:[{url:${JSON.stringify(base)}+"/clip.mp4",format:"progressive",label:"原画"}]})
      }
    });`;
  const imported = await dispatch({action:"import",params:{code}});
  assert(imported.ok, JSON.stringify(imported));
  await page.evaluate(() => localStorage.setItem("hpp.preferences", JSON.stringify({autoNext:false})));
  await page.reload();

  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const rail = page.getByRole("navigation", {name:"主导航"});
  const details = page.getByRole("dialog", {name:"作品详情"});
  const watching = page.locator(".hg-watching video");
  const saved = () => page.waitForResponse(r => r.url().endsWith("/__hpp_test_ipc") && r.request().postDataJSON().action === "library.progress.set" && r.request().postDataJSON().params.positionSec >= 3);
  // The home queue is shuffled, so each work is continued whichever order it arrives in.
  const works = {"续播测试剧":"第1集 /", "多列表测试剧":"次列表分集 /"};
  for (let index = 0; index < 2; index++) {
    if (index) {
      await rail.getByRole("button", {name:"首页", exact:true}).click();
      await page.getByRole("button", {name:"下一个", exact:true}).click();
    }
    await page.locator(".mode-preview video").waitFor();
    const title = await page.locator(".hg-preview-copy h1").innerText();
    assert(title in works, title);
    const stored = saved();
    await page.locator(".mode-preview video").evaluate(video => { video.currentTime = 3; video.dispatchEvent(new Event("timeupdate")); video.pause(); });
    await stored;

    await rail.getByRole("button", {name:"我的", exact:true}).click();
    await page.getByRole("navigation", {name:"片库分栏"}).getByRole("button", {name:/^历史/}).click();
    const card = page.locator(".hpp-local-entry").filter({hasText:title});
    assert.match(await card.innerText(), /看到 0:03/);
    await card.getByRole("button", {name:"继续观看", exact:true}).click();
    await page.waitForFunction(() => { const video = document.querySelector(".hg-watching video"); return video?.readyState >= 2 && video.currentTime > .2; });
    const position = await watching.evaluate(video => video.currentTime);
    assert(position >= 3, `${title}: expected to resume at 3s, started at ${position}s`);
    const heading = await page.locator(".hg-watch-title").innerText();
    assert(heading.includes(works[title]), `${title}: expected ${works[title]}, got ${heading.replace(/\n/g, " | ")}`);
    await page.getByRole("button", {name:"返回", exact:true}).click();
  }
  // Completed Episode 1 must reset its playback position so re-selecting Episode 1 with autoNext enabled never bounces straight back to Episode 2.
  await page.evaluate(() => localStorage.setItem("hpp.preferences", JSON.stringify({autoNext:true})));
  await page.reload();
  await rail.getByRole("button", {name:"我的", exact:true}).click();
  await page.getByRole("navigation", {name:"片库分栏"}).getByRole("button", {name:/^历史/}).click();
  await page.locator(".hpp-local-entry").filter({hasText:"续播测试剧"}).getByRole("button", {name:"继续观看", exact:true}).click();
  await page.waitForFunction(() => { const v = document.querySelector(".hg-watching video"); return v && v.readyState >= 2 && Number.isFinite(v.duration) && v.duration > 2; });
  // Seek near the end of Episode 1 so it finishes and auto-advances to Episode 2.
  await watching.evaluate(v => { v.currentTime = Math.max(0, v.duration - 0.5); void v.play(); });
  await page.waitForFunction(() => document.querySelector(".hg-watch-title")?.textContent?.includes("第2集"), { timeout: 10000 });
  // Switch back to Episode 1 via the episode picker; it must restart near 00:00 and stay on Episode 1.
  await page.getByRole("button", {name:"选集", exact:true}).click();
  await page.locator(".desktop-dock-panel").getByRole("button", {name:"第1集", exact:true}).click();
  await page.waitForFunction(() => document.querySelector(".hg-watch-title")?.textContent?.includes("第1集"), { timeout: 10000 });
  await page.waitForTimeout(1500);
  const replayedHeading = await page.locator(".hg-watch-title").innerText();
  const replayedTime = await watching.evaluate(v => v.currentTime);
  assert(replayedHeading.includes("第1集"), `Re-selecting completed Episode 1 bounced away: ${replayedHeading.replace(/\n/g, " | ")}`);
  assert(replayedTime < 4, `Completed Episode 1 should restart from 00:00, got ${replayedTime}s`);
  await page.getByRole("button", {name:"返回", exact:true}).click();

  assert.deepEqual(errors, []);
  report.passed.push("History continues an episode saved by the home feed and replaying a completed episode resets to 00:00 without bouncing to the next episode");
}
