'use strict';
// 分析模块: RQ1 分布 / RQ2 核心识别 / RQ3 演化 / RQ4 风险
// 输出 results/*.json 供可视化与报告使用
const fs = require('fs');
const path = require('path');
const { pool } = require('./db');

const OUT_DIR = path.resolve(__dirname, '..', 'results');
const SYSTEMS = ['NPM', 'PYPI'];

// ---------- 图加载 ----------
async function loadGraph(system) {
  const { rows } = await pool.query(
    `SELECT name, dst_name FROM deps WHERE system=$1 AND kind NOT LIKE 'dev%'
     AND kind NOT LIKE 'peer%'`, [system]
  );
  const adj = new Map();   // src -> dst[]
  const radj = new Map();  // dst -> src[] (入边)
  const nodes = new Set();
  for (const r of rows) {
    nodes.add(r.name); nodes.add(r.dst_name);
    if (!adj.has(r.name)) adj.set(r.name, []);
    adj.get(r.name).push(r.dst_name);
    if (!radj.has(r.dst_name)) radj.set(r.dst_name, []);
    radj.get(r.dst_name).push(r.name);
  }
  return { nodes, adj, radj, edgeCount: rows.length };
}

// ---------- RQ1: 度分布 ----------
function degreeDistribution(nodes, adj, radj) {
  const inHist = new Map(), outHist = new Map();
  let maxIn = { name: null, d: -1 }, maxOut = { name: null, d: -1 };
  for (const n of nodes) {
    const di = (radj.get(n) || []).length;
    const do_ = (adj.get(n) || []).length;
    inHist.set(di, (inHist.get(di) || 0) + 1);
    outHist.set(do_, (outHist.get(do_) || 0) + 1);
    if (di > maxIn.d) maxIn = { name: n, d: di };
    if (do_ > maxOut.d) maxOut = { name: n, d: do_ };
  }
  // 稀疏化输出 (度值分桶: d<=100 精确, 之后对数分桶)
  const bucket = (hist) => {
    const out = [];
    for (const [d, c] of [...hist.entries()].sort((a, b) => a[0] - b[0])) {
      if (d <= 100 || Math.log2(d) % 1 === 0) out.push({ d, count: c });
    }
    return out;
  };
  // 幂律拟合 (Clauset 方法: x >= xmin 的 MLE), xmin 取 1 与 10 两档粗估
  function fitPowerLaw(hist, xmin) {
    let sum = 0, n = 0;
    for (const [d, c] of hist) {
      if (d >= xmin) { sum += c * Math.log(d); n += c; }
    }
    if (n === 0) return null;
    const alpha = 1 + n / sum;
    return { xmin, alpha: +alpha.toFixed(3), n };
  }
  return {
    maxIn, maxOut,
    inDist: bucket(inHist), outDist: bucket(outHist),
    fit: {
      in_x1: fitPowerLaw(inHist, 1), in_x10: fitPowerLaw(inHist, 10),
      out_x1: fitPowerLaw(outHist, 1),
    },
  };
}

// ---------- RQ2: PageRank ----------
function pagerank(nodes, adj, iters = 30, d = 0.85) {
  const idx = new Map([...nodes].map((n, i) => [n, i]));
  const N = nodes.size;
  let pr = new Float64Array(N).fill(1 / N);
  const outDeg = new Int32Array(N);
  for (const [src, dsts] of adj) outDeg[idx.get(src)] = dsts.length;
  // 反向边列表
  const rev = Array.from({ length: N }, () => []);
  for (const [src, dsts] of adj) {
    const s = idx.get(src);
    for (const t of dsts) rev[idx.get(t)].push(s);
  }
  for (let it = 0; it < iters; it++) {
    const next = new Float64Array(N).fill((1 - d) / N);
    let dangling = 0;
    for (let i = 0; i < N; i++) if (outDeg[i] === 0) dangling += pr[i];
    const base = (1 - d + d * dangling) / N;
    for (let i = 0; i < N; i++) next[i] += base;
    for (let t = 0; t < N; t++) {
      const srcs = rev[t];
      let sum = 0;
      for (const s of srcs) sum += pr[s] / outDeg[s];
      next[t] += d * sum;
    }
    pr = next;
  }
  const ranked = [...nodes].map((n) => ({ name: n, score: pr[idx.get(n)] }))
    .sort((a, b) => b.score - a.score);
  return ranked;
}

// ---------- RQ2: K-core (标准 degeneracy 剥离) ----------
function kcore(nodes, adj, radj) {
  // 邻接 (去重)
  const nbrs = new Map();
  for (const n of nodes) {
    nbrs.set(n, new Set([...(adj.get(n) || []), ...(radj.get(n) || [])]));
    nbrs.get(n).delete(n);
  }
  const deg = new Map();
  const maxDeg = [...nbrs.values()].reduce((m, s) => Math.max(m, s.size), 0);
  const bins = Array.from({ length: maxDeg + 1 }, () => new Set());
  for (const n of nodes) {
    const d = nbrs.get(n).size;
    deg.set(n, d);
    bins[d].add(n);
  }
  const coreNum = new Map();
  for (let d = 0; d <= maxDeg; d++) {
    while (bins[d].size) {
      const n = bins[d].values().next().value;
      bins[d].delete(n);
      coreNum.set(n, d);
      deg.set(n, -1); // 已移除
      for (const nb of nbrs.get(n)) {
        const nd = deg.get(nb);
        if (nd > d) {
          bins[nd].delete(nb);
          bins[nd - 1].add(nb);
          deg.set(nb, nd - 1);
        }
      }
    }
  }
  return [...coreNum.entries()].map(([name, c]) => ({ name, core: c }))
    .sort((a, b) => b.core - a.core);
}

// ---------- RQ3: 演化 ----------
async function evolution(system) {
  // 包数量随时间增长 (以每包最早版本发布时间为准)
  const { rows } = await pool.query(
    `SELECT p.name, min(v.published_at) AS first_pub, count(DISTINCT v.version) AS nver
     FROM packages p JOIN package_versions v
       ON v.system=p.system AND v.name=p.name
     WHERE p.system=$1 AND v.published_at IS NOT NULL
     GROUP BY p.name`, [system]
  );
  const byYear = new Map();
  for (const r of rows) {
    const y = new Date(r.first_pub).getFullYear();
    if (!byYear.has(y)) byYear.set(y, { newPkgs: 0, versions: 0 });
    const o = byYear.get(y);
    o.newPkgs++; o.versions += Number(r.nver);
  }
  // 依赖数量随版本演化: 取入度 Top20 的包, 看其各版本依赖数变化 (按发布时间排序)
  const { rows: topNames } = await pool.query(
    `SELECT dst_name, count(*) c FROM deps WHERE system=$1
     GROUP BY 1 ORDER BY c DESC LIMIT 20`, [system]
  );
  const { rows: verDeps } = await pool.query(
    `SELECT d.name, d.version, count(*) c, min(v.published_at) pub
     FROM deps d LEFT JOIN package_versions v
       ON v.system=d.system AND v.name=d.name AND v.version=d.version
     WHERE d.system=$1 AND d.name = ANY($2)
     GROUP BY 1,2 ORDER BY pub`, [system, topNames.map(r => r.dst_name)]
  );
  const byPkg = new Map();
  for (const r of verDeps) {
    if (!byPkg.has(r.name)) byPkg.set(r.name, []);
    byPkg.get(r.name).push({ version: r.version, deps: Number(r.c) });
  }
  // 只保留有多个版本的包 (单版本无演化可言)
  const depsByVersion = [...byPkg.entries()].filter(([, v]) => v.length > 1);
  const historicalPath = path.resolve(__dirname, '..', 'results', 'historical.json');
  let historical = {};
  if (fs.existsSync(historicalPath)) historical = JSON.parse(fs.readFileSync(historicalPath, 'utf8'))[system] || {};
  return {
    byYear: [...byYear.entries()].sort((a, b) => a[0] - b[0]).map(([y, o]) => ({ year: y, ...o })),
    depsByVersion,
    historical,
  };
}

// ---------- RQ4: 风险 (传递依赖闭包) ----------
function reverseClosure(source, radj, nodes) {
  const seen = new Set([source]);
  const stack = [source];
  while (stack.length) {
    const n = stack.pop();
    for (const s of radj.get(n) || []) {
      if (!seen.has(s)) { seen.add(s); stack.push(s); }
    }
  }
  seen.delete(source);
  return seen;
}

// ---------- 主流程 ----------
async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const system of SYSTEMS) {
    console.log(`=== ${system} ===`);
    const g = await loadGraph(system);
    console.log(`nodes=${g.nodes.size} edges=${g.edgeCount}`);
    const result = { system, nodes: g.nodes.size, edges: g.edgeCount };

    result.rq1 = degreeDistribution(g.nodes, g.adj, g.radj);
    console.log('RQ1 done, maxIn=', result.rq1.maxIn);

    const pr = pagerank(g.nodes, g.adj);
    result.rq2_pagerank_top50 = pr.slice(0, 50);

    const kc = kcore(g.nodes, g.adj, g.radj);
    result.rq2_kcore_top50 = kc.slice(0, 50);
    result.rq2_kcore_max = kc[0] ? kc[0].core : 0;

    const inTop = [...g.nodes]
      .map((n) => ({ name: n, indegree: (g.radj.get(n) || []).length }))
      .sort((a, b) => b.indegree - a.indegree).slice(0, 50);
    result.rq2_indegree_top50 = inTop;

    // RQ4: 对入度 Top20 做逆向闭包
    result.rq4 = inTop.slice(0, 20).map((t) => {
      const c = reverseClosure(t.name, g.radj, g.nodes);
      return { name: t.name, indegree: t.indegree, transitive_dependents: c.size };
    });
    console.log('RQ2/RQ4 done');

    result.rq3 = await evolution(system);
    console.log('RQ3 done');

    fs.writeFileSync(path.join(OUT_DIR, `analysis.${system}.json`), JSON.stringify(result, null, 1));
    console.log(`saved results/analysis.${system}.json`);
  }
  await pool.end();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
