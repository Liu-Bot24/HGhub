import assert from "node:assert/strict";
import { join } from "node:path";

export async function testHomeRecovery({page, dispatch, base, report, output}) {
  const source = id => `export const meta={id:"${id}",name:"测试片源",version:"1.0.0",protocol:1,allowInsecureHttp:true,defaultHeaders:{"X-Fixture-Token":"local-fixture"}};
    export default () => ({
      feed:{list(){return {items:[{id:"first",title:"本地推荐",entryEpisodeId:"one"}]}}},
      media:{getDetail(){return {id:"first",title:"本地推荐",playlists:[{id:"list",episodes:[{id:"one",index:1}]}]}},
        resolvePlayback(){return {streams:[{url:"${base}/clip.mp4",format:"progressive"}]}}}
    });`;
  const add = async id => assert((await dispatch({action:"import",params:{code:source(id)}})).ok);
  await add("test.retry");
  await page.evaluate(()=>localStorage.setItem("hpp.preferences",JSON.stringify({homeMode:"all",autoNext:false})));
  let failure = "NETWORK", attempts = 0, healthy = 0;
  await page.route("**/__hpp_test_ipc", route => {
    const {action,params} = route.request().postDataJSON();
    if (action !== "call" || params.method !== "feed.list") return route.fallback();
    if (params.id === "test.healthy") { healthy++; return route.fallback(); }
    attempts++;
    if (!failure) return route.fallback();
    return route.fulfill({json:{ok:false,error:{code:failure,message:failure==="NETWORK"?"DNS 解析失败":"需要登录"}}});
  });
  const rail = page.locator(".hg-tabbar");
  const tab = name => rail.getByRole("button",{name,exact:true}).click();
  const playing = () => page.waitForFunction(()=>document.querySelector(".mode-preview video")?.currentTime > .1,null,{timeout:5000});
  const failed = () => page.getByText(/DNS 解析失败/).first().waitFor({state:"attached",timeout:4000});
  await page.reload();
  await failed();
  await tab("分类");
  await page.waitForTimeout(1700);
  assert.equal(attempts,1,"no retry while the user is browsing another page");
  failure = null;
  await tab("首页");
  await playing();
  assert.equal(attempts,2);
  assert.equal(await page.getByText(/DNS 解析失败/).count(),0);
  report.passed.push("Returning to Home after a failed feed recovers without reselecting the source");

  attempts=0; failure="NETWORK";
  await page.reload(); await failed();
  failure=null;
  await playing();
  assert.equal(attempts,2);
  report.passed.push("Transient startup DNS failure recovers without interaction");

  attempts=0; failure="NETWORK";
  await page.reload(); await failed();
  await page.waitForTimeout(7200);
  assert.equal(attempts,3);
  assert(await page.getByRole("button",{name:"重试片源",exact:true}).isVisible());
  assert.equal(await page.getByText("暂无可播放内容").count(),0);
  await page.screenshot({path:join(output,"home-network.png")});
  failure=null;
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await playing();
  assert.equal(attempts,4);
  report.passed.push("Persistent failure stops after two retries, keeps a visible retry button and recovers on reconnect");

  attempts=0; failure="NETWORK";
  await page.reload(); await failed();
  failure=null;
  await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await playing();
  assert.equal(attempts,2);
  report.passed.push("Foreground recovery retries only the failed feed");

  await add("test.healthy");
  attempts=0; failure="AUTH_REQUIRED";
  await page.reload(); await playing();
  await page.waitForTimeout(2100);
  assert.equal(attempts,1);
  failure=null;
  await page.locator(".hpp-home-errors summary").click();
  await page.getByRole("button",{name:"重试片源",exact:true}).click();
  await page.locator(".hpp-home-errors").waitFor({state:"detached",timeout:3000});
  assert.equal(attempts,2);
  assert.equal(healthy,1);
  report.passed.push("No automatic auth retry and no disruption to a working source");
}
