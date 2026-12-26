#!/usr/bin/python3
"""Freeze a Tauri iOS release into a small, offline-linkable Xcode project."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
TAURI = ROOT / "src-tauri"
GEN = TAURI / "gen/apple"
SCHEME = "huangguo-client_iOS"


def prepare(simulator=False, ipad=False):
    os.umask(0o077)
    target = "aarch64-apple-ios" + ("-sim" if simulator else "")
    archive = TAURI / "target" / target / "release/libhuangguo_client_lib.a"
    dest = TAURI / "target" / (("ipad" if ipad else "ios") + ("-simulator" if simulator else "-signing"))
    spec = (GEN / "project.yml").read_text()
    if "    preBuildScripts:" not in spec or "name: Build Rust Code" not in spec:
        raise ValueError("Unsupported Tauri build phase")
    spec = spec.split("    preBuildScripts:")[0]
    base = json.loads((TAURI / "tauri.conf.json").read_text())["identifier"]
    ios = json.loads((TAURI / "tauri.ios.conf.json").read_text())
    generated = ios.get("identifier", base)
    identifier = json.loads(os.environ.get("TAURI_CONFIG", "{}")).get("identifier", generated)
    if not re.fullmatch(r"[A-Za-z0-9-]+(?:[.][A-Za-z0-9-]+)+", identifier):
        raise ValueError("Invalid iOS bundle identifier")
    spec = spec.replace(generated, identifier)
    if identifier.encode() not in archive.read_bytes():
        raise ValueError("Rust app identifier differs from signing target. Check TAURI_CONFIG")
    spec = spec.replace("fileGroups: [../../src]", "").replace("      - path: Externals", "")
    spec = spec.replace('$(PROJECT_DIR)/Externals/arm64/$(CONFIGURATION)', '$(PROJECT_DIR)')
    spec = spec.replace("        LSRequiresIPhoneOS: true", """        LSRequiresIPhoneOS: true
        NSAppTransportSecurity:
          NSAllowsLocalNetworking: true
        NSPhotoLibraryUsageDescription: 选择照片作为本机作品封面""")
    spec = re.sub(r'CFBundleVersion: .*', 'CFBundleVersion: "$(CURRENT_PROJECT_VERSION)"', spec)
    spec = spec.replace("      DEVELOPMENT_TEAM: ABCDE12345", "      CURRENT_PROJECT_VERSION: 1")
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        work = Path(tmp)
        for name in ["Sources", "Assets.xcassets", "assets", SCHEME]:
            shutil.copytree(GEN/name, work/name)
        shutil.copyfile(GEN/"LaunchScreen.storyboard", work/"LaunchScreen.storyboard")
        shutil.copyfile(archive, work/"libapp.a")
        (work/"project.yml").write_text(spec)
        subprocess.run(["xcodegen","generate"],cwd=work,check=True)
        pbx = (work/"huangguo-client.xcodeproj/project.pbxproj").read_text()
        if "PBXShellScriptBuildPhase" in pbx or identifier not in pbx:
            raise ValueError("Unexpected build phase or app identifier")
        if dest.exists():
            dest.rename(Path(tmp).with_suffix(".previous"))
        work.rename(dest)
    print(dest)


if __name__ == "__main__":
    prepare("--sim" in sys.argv, "--ipad" in sys.argv)
