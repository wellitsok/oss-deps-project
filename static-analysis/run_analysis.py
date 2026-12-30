# -*- coding: utf-8 -*-
"""
驱动: 从 PyPI 下载核心包源码 (sdist), 解压并运行 ast 静态分析
目标选取: 直接采用依赖分析 (RQ2) 识别出的 PyPI 核心包
"""
import json
import os
import subprocess
import sys
import tarfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SRCDIR = os.path.join(HERE, "sources")
OUTDIR = os.path.join(HERE, "..", "results")
TARGETS = ["requests", "click", "rich"]  # RQ2 PyPI 入度榜单中的知名项目


def download(name: str) -> str | None:
    os.makedirs(SRCDIR, exist_ok=True)
    r = subprocess.run(
        [sys.executable, "-m", "pip", "download", "--no-deps", "--no-binary", ":all:",
         "-d", SRCDIR, name],
        capture_output=True, text=True)
    if r.returncode != 0:
        print(f"[download] {name} failed: {r.stderr.strip()[-200:]}")
        return None
    for f in sorted(os.listdir(SRCDIR)):
        if f.startswith(name.replace("-", "_")) and (f.endswith(".tar.gz") or f.endswith(".zip")):
            return os.path.join(SRCDIR, f)
    return None


def extract(archive: str) -> str:
    dest = os.path.join(SRCDIR, os.path.basename(archive).split(".tar.gz")[0].split(".zip")[0])
    if os.path.isdir(dest):
        return dest
    if archive.endswith(".tar.gz"):
        with tarfile.open(archive) as t:
            t.extractall(SRCDIR)
    else:
        with zipfile.ZipFile(archive) as z:
            z.extractall(SRCDIR)
    return dest


def main():
    os.makedirs(OUTDIR, exist_ok=True)
    summary = {}
    for name in TARGETS:
        print(f"=== {name} ===")
        archive = download(name)
        if not archive:
            continue
        src = extract(archive)
        out = os.path.join(OUTDIR, f"static.{name}.json")
        r = subprocess.run([sys.executable, os.path.join(HERE, "analyze.py"), src, out],
                           capture_output=True, text=True)
        print(r.stdout.strip() or r.stderr.strip()[-300:])
        if os.path.exists(out):
            summary[name] = json.load(open(out, encoding="utf-8"))
    with open(os.path.join(OUTDIR, "static-analysis.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=1)
    print("wrote results/static-analysis.json")


if __name__ == "__main__":
    main()
