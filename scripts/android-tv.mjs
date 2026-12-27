// Apply after the regular Android resources have been synchronized.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const app = fileURLToPath(new URL("../src-tauri/gen/android/app/", import.meta.url));
const tv = process.env.VITE_HGHUB_TV === "1";
function configure(file, original, television) {
  const path = join(app, file);
  const contents = readFileSync(path,"utf8");
  const current = contents.includes(television) ? television : original;
  if (!contents.includes(current)) throw new Error("Unexpected Android template in " + file);
  writeFileSync(path, contents.replace(current, tv ? television : original));
}
configure("build.gradle.kts", 'applicationId = "com.hghub.player"', 'applicationId = "com.hghub.player.tv"');
const manifest = "src/main/AndroidManifest.xml";
configure(manifest,'<uses-feature android:name="android.software.leanback" android:required="false" />',
  '<uses-feature android:name="android.software.leanback" android:required="true" />\n    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />');
configure(manifest,'android:name=".MainActivity"', 'android:name=".MainActivity" android:screenOrientation="landscape" android:banner="@drawable/tv_banner"');
configure(manifest,'android:label="@string/app_name"','android:label="@string/app_name" android:banner="@drawable/tv_banner"');
for(const id of ["app_name","main_activity_title"]) {
  configure("src/main/res/values/strings.xml", '<string name="'+id+'">HGhub</string>', '<string name="'+id+'">HGhub TV</string>');
}
if (tv) {
  const folder=join(app,"src/main/res/drawable-xhdpi");
  mkdirSync(folder,{recursive:true});
  copyFileSync(new URL("../src-tauri/android/tv_banner.png",import.meta.url),join(folder,"tv_banner.png"));
}
