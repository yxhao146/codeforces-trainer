from __future__ import annotations

import hashlib
import json
import shutil
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
RELEASE_ROOT = ROOT / "release"


def main() -> None:
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    bridge_manifest = json.loads(
        (ROOT / "browser-extension" / "manifest.json").read_text(encoding="utf-8")
    )
    version = package["version"]
    bridge_version = bridge_manifest["version"]

    share_dir = RELEASE_ROOT / f"codeforces-trainer-{version}-share"
    source_vsix = RELEASE_ROOT / "packages" / f"codeforces-trainer-{version}.vsix"
    source_clion = RELEASE_ROOT / "packages" / f"codeforces-trainer-clion-{version}.zip"
    bridge_zip = share_dir / f"CodeforcesTrainerBridge-{bridge_version}.zip"
    output_zip = RELEASE_ROOT / f"codeforces-trainer-{version}-share.zip"
    documentation = RELEASE_ROOT / "使用说明与项目介绍.md"
    license_file = ROOT / "LICENSE"

    for source in (source_vsix, source_clion, documentation, license_file):
        if not source.is_file():
            raise FileNotFoundError(source)

    with zipfile.ZipFile(source_clion) as archive:
        names = set(archive.namelist())
        required = {
            "codeforces-trainer-clion/backend/host.cjs",
            "codeforces-trainer-clion/backend/bridge.js",
            "codeforces-trainer-clion/media/main.js",
            "codeforces-trainer-clion/media/main.css",
            "codeforces-trainer-clion/runtime/win-x64/node.exe",
            "codeforces-trainer-clion/runtime/NODE-LICENSE.txt",
        }
        missing = required - names
        if missing:
            raise RuntimeError(f"CLion 安装包缺少必要文件：{sorted(missing)}")
        if any(name.startswith("/") or ".." in Path(name).parts for name in names):
            raise RuntimeError("CLion 安装包包含不安全路径")

    with zipfile.ZipFile(source_vsix) as archive:
        names = set(archive.namelist())
        if "extension/dist/extension.js" not in names or "extension/media/main.js" not in names:
            raise RuntimeError("VS Code 安装包缺少扩展或页面产物")
        if any("/clion/" in name or name.endswith(".zip") for name in names):
            raise RuntimeError("VS Code 安装包混入了 CLion 或其他 ZIP 产物")

    share_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(documentation, share_dir / documentation.name)
    shutil.copy2(license_file, share_dir / license_file.name)
    shutil.copy2(source_vsix, share_dir / source_vsix.name)
    shutil.copy2(source_clion, share_dir / source_clion.name)

    bridge_files = ("manifest.json", "background.js", "popup.html", "popup.js")
    with zipfile.ZipFile(
        bridge_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9
    ) as archive:
        for name in bridge_files:
            source = ROOT / "browser-extension" / name
            if not source.is_file():
                raise FileNotFoundError(source)
            archive.write(source, f"CodeforcesTrainerBridge/{name}")

    artifacts = [source_vsix.name, source_clion.name, bridge_zip.name]
    release_manifest = {
        "product": "Codeforces Trainer",
        "version": version,
        "bridgeVersion": bridge_version,
        "clion": {"platform": "Windows x64", "sinceBuild": "243", "target": "2024.3+"},
        "files": [
            {
                "name": name,
                "size": (share_dir / name).stat().st_size,
                "sha256": hashlib.sha256((share_dir / name).read_bytes()).hexdigest(),
            }
            for name in artifacts
        ],
    }
    (share_dir / "release.json").write_text(
        json.dumps(release_manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    with zipfile.ZipFile(
        output_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9
    ) as archive:
        for source in sorted(share_dir.iterdir(), key=lambda item: item.name):
            if source.is_file():
                archive.write(source, f"CodeforcesTrainer-{version}/{source.name}")

    print(f"VS Code 安装包：{source_vsix}")
    print(f"CLion 安装包：{source_clion}")
    print(f"发布目录：{share_dir}")
    print(f"统一发行包：{output_zip}")
    print(f"压缩包大小：{output_zip.stat().st_size} 字节")


if __name__ == "__main__":
    main()
