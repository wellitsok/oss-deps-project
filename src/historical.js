'use strict';
// 回溯核心包的历史版本依赖: 对入度 Top20 的包, 从 deps.dev 拉取其
// 历史版本的 requirements, 构建 "依赖数随时间演化" 时间序列
// 结果缓存 results/historical.json, 已缓存则跳过网络请求
const fs = require('fs');
const path = require('path');
const { pool } = require('./db');

const API = 'https://api.deps.dev/v3alpha';
const OUT = path.resolve(__dirname, '..', 'results', 'historical.json');
const POINTS = 15; // 每包取 15 个时间点

async function fetchJson(url, retries = 4) {
  let delay = 800;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (res.status === 200) return await res.json();
      if (res.status === 404) return null;
      throw new Error('HTTP ' + res.status);
    } catch (e) {
      if (i === retries) return null;
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
    }
  }
}

async function main() {
  const out = {};
  for (const system of ['NPM', 'PYPI']) {
    out[system] = {};
    const { rows: top } = await pool.query(
      `SELECT dst_name, count(*) c FROM deps WHERE system=$1
       GROUP BY 1 ORDER BY c DESC LIMIT 20`, [system]
    );
    for (const { dst_name: name } of top) {
      // 该包的全部版本 + 发布时间 (按时间升序)
      const { rows: vers } = await pool.query(
        `SELECT version, published_at FROM package_versions
         WHERE system=$1 AND name=$2 AND published_at IS NOT NULL
           AND is_deprecated = false
         ORDER BY published_at`, [system, name]
      );
      if (vers.length < 3) { out[system][name] = { series: [] }; continue; }
      // 均匀取 POINTS 个版本
      const picked = [];
      for (let i = 0; i < POINTS; i++) {
        const idx = Math.floor(i * (vers.length - 1) / (POINTS - 1));
        picked.push(vers[idx]);
      }
      // 去重 (时间相同可能选中重复)
      const seenV = new Set(); const uniq = [];
      for (const v of picked) if (!seenV.has(v.version)) { seenV.add(v.version); uniq.push(v); }
      const series = [];
      for (const v of uniq) {
        const url = `${API}/systems/${system.toLowerCase()}/packages/${encodeURIComponent(name)}/versions/${encodeURIComponent(v.version)}:requirements`;
        const req = await fetchJson(url);
        let deps = 0;
        if (req) {
          if (req.npm) {
            for (const g of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
              deps += (req.npm[g] && req.npm[g].dependencies || []).length;
            }
          } else if (req.pypi) deps += (req.pypi.dependencies || []).length;
        }
        series.push({ version: v.version, date: v.published_at, deps });
      }
      out[system][name] = { series };
      console.log(`[${system}] ${name}: ${series.length} points`);
    }
  }
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log('wrote', OUT);
  await pool.end();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
