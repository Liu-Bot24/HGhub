export async function selectCategorySource(page, name) {
  await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "分类", exact: true }).click();
  await page.getByRole("navigation", { name: "分类片源" }).getByRole("button", { name, exact: true }).click();
}
export async function openRecommendations(page, name) {
  await selectCategorySource(page, name);
  await page.getByRole("button", { name: `推荐分区 · ${name}`, exact: true }).click();
}
export const installedTab = page => page.getByRole("navigation", { name: "插件中心分栏" }).getByRole("button", { name: /^已安装/ }).click();
export const importTab = page => page.getByRole("navigation", { name: "插件中心分栏" }).getByRole("button", { name: /^导入与(列表)?订阅$/ }).click();

export async function playerPanel(page, panel) {
  const button = name => page.getByRole("button", {name,exact:true});
  if (await page.locator("dialog[open].hg-detail-dialog, dialog[open] .hg-watch-action").count()) {
    await button("关闭详情").click();
  }
  await page.locator(".mode-full").first().hover({force:true});
  if (await page.locator(".legacy-panel-heading").count()) await button("关闭面板").click();
  if (panel === "选集") return button(panel).click();
  await button("更多").click();
  await page.locator(".hg-more-menu").getByRole("button",{name:panel==="播放设置"?"画质与线路":panel==="详情"?"作品详情":panel,exact:true}).click();
}
export async function chooseEpisode(page, name) {
  await playerPanel(page, '选集');
  await page.getByRole('button', {name, exact: true}).click();
  await playerPanel(page, '播放设置');
}
