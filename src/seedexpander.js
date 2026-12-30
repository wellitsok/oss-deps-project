'use strict';
// 种子扩展器: 大规模采样包名作为采集种子
//  - NPM : registry 搜索 API (a-z0-9 各取前 N 页, 按月下载量排序)
//  - PYPI: 镜像 simple 全量索引, 随机抽样
const fs = require('fs');
const path = require('path');

const NPM_TARGET = 40000;
const PYPI_TARGET = 40000;
const DATA_DIR = path.resolve(__dirname, '..', 'data');

function normalizePyPI(name) {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

async function collectNpmNames() {
  const map = new Map(); // name -> monthly downloads
  // 搜索 API 要求 text >= 2 字符, 用两字母前缀扫描
  const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
  const prefixes = [];
  for (const a of letters) for (const b of letters) prefixes.push(a + b);
  let pages = 0, ok = 0;
  for (const prefix of prefixes) {
    for (const from of [0, 250]) {
      pages++;
      const url = `https://registry.npmjs.org/-/v1/search?text=${prefix}&size=250&from=${from}`;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) continue;
        const json = await res.json();
        for (const o of json.objects || []) {
          const name = o.package && o.package.name;
          if (name) map.set(name, (o.downloads && o.downloads.monthly) || 0);
        }
        ok++;
      } catch (e) { /* 单页失败忽略 */ }
      if (pages % 100 === 0) console.log(`[npm-search] ${pages}/${prefixes.length * 2} pages ok=${ok}, ${map.size} unique`);
    }
  }
  console.log(`[npm-search] done: ${map.size} unique from ${ok} pages`);
  const sorted = [...map.entries()].sort((a, b) => b[1] - a[1]);
  return sorted.slice(0, NPM_TARGET).map(([n]) => n);
}

async function collectPypiNames() {
  // 优先使用已下载的镜像索引缓存
  const cachePath = '/tmp/pypi-simple.html';
  let html = fs.readFileSync(cachePath, 'utf8');
  const names = new Set();
  const re = /<a href="[^"]*">([^<]+)<\/a>/g;
  let m;
  while ((m = re.exec(html)) !== null) names.add(normalizePyPI(m[1]));
  console.log(`[pypi-index] parsed ${names.size} unique normalized names`);
  const all = [...names];
  // Fisher-Yates 随机抽样
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all.slice(0, PYPI_TARGET);
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const npm = await collectNpmNames();
  fs.writeFileSync(path.join(DATA_DIR, 'seeds.NPM.txt'), npm.join('\n'));
  console.log(`[npm] wrote ${npm.length} seeds`);
  const pypi = await collectPypiNames();
  fs.writeFileSync(path.join(DATA_DIR, 'seeds.PYPI.txt'), pypi.join('\n'));
  console.log(`[pypi] wrote ${pypi.length} seeds`);
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
