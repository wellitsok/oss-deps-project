'use strict';
// deps.dev 滚雪球采集器
// BFS: 从种子包出发, 取每个包的版本列表 + 最新稳定版本的依赖, 沿依赖边扩展
const fs = require('fs');
const path = require('path');
const config = require('./config');const { pool, initSchema, copyRows, copyInto, mergeInto } = require('./db');

const API = 'https://api.deps.dev/v3alpha';

// ---------- JSONL 原始缓存 ----------
const jsonlStreams = new Map();
function jsonlFile(system, kind) {
  const key = `${system}.${kind}`;
  if (!jsonlStreams.has(key)) {
    const dir = path.resolve(__dirname, '..', config.dataDir);
    fs.mkdirSync(dir, { recursive: true });
    jsonlStreams.set(
      key,
      fs.createWriteStream(path.join(dir, `${system}.${kind}.jsonl`), { flags: 'a' })
    );
  }
  return jsonlStreams.get(key);
}
function cacheLine(system, kind, obj) {
  if (!config.cacheRaw) return;
  jsonlFile(system, kind).write(JSON.stringify(obj) + '\n');
}

// ---------- 带退避重试的 HTTP ----------
async function fetchJson(url, retries = 5) {
  let delay = config.backoffBaseMs;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(config.requestTimeoutMs),
        headers: { 'User-Agent': 'course-project-oss-deps/0.1' },
      });
      if (res.status === 200) return await res.json();
      if (res.status === 404) return null; // 包不存在
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      return null; // 其他 4xx 视为不可用
    } catch (e) {
      if (i === retries) throw e;
      const wait = delay + Math.random() * 500;
      console.warn(`  retry ${i + 1} (${e.message}) in ${Math.round(wait)}ms: ${url}`);
      await new Promise((r) => setTimeout(r, wait));
      delay = Math.min(delay * 2, config.backoffMaxMs);
    }
  }
}

// ---------- 采集逻辑 ----------
const KIND_MAP = {
  dependencies: 'runtime',
  devDependencies: 'dev',
  optionalDependencies: 'optional',
  peerDependencies: 'peer',
};

async function fetchPackage(system, name) {
  const url = `${API}/systems/${system.toLowerCase()}/packages/${encodeURIComponent(name)}`;
  const pkg = await fetchJson(url);
  if (!pkg || !pkg.versions || !pkg.versions.length) return { pkg: null, target: null };
  cacheLine(system, 'packages', pkg);

  // 选目标版本: 优先 isDefault 且非弃用, 其次最新发布的非弃用版本
  const stable = pkg.versions.filter((v) => !v.isDeprecated);
  const def = stable.find((v) => v.isDefault);
  const latest = def || stable.sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1))[0]
    || pkg.versions[pkg.versions.length - 1];
  return { pkg, target: latest.versionKey.version };
}

async function fetchRequirements(system, name, version) {
  const url =
    `${API}/systems/${system.toLowerCase()}/packages/${encodeURIComponent(name)}` +
    `/versions/${encodeURIComponent(version)}:requirements`;
  const req = await fetchJson(url);
  if (req) cacheLine(system, 'requirements', req);
  return req;
}

// ---------- 主流程 ----------
async function collectSystem(system, target) {
  const visited = new Set();
  const { rows } = await pool.query(
    'SELECT name FROM packages WHERE system=$1', [system]
  );
  rows.forEach((r) => visited.add(r.name));
  // 种子 = 内置种子 + 种子文件(如有) , 过滤已访问
  let seeds = [...config.seeds[system]];
  const seedFile = path.join(__dirname, '..', config.dataDir, `seeds.${system}.txt`);
  if (fs.existsSync(seedFile)) {
    const extra = fs.readFileSync(seedFile, 'utf8').split('\n')
      .map((s) => s.trim()).filter(Boolean);
    console.log(`[${system}] seed file: +${extra.length}`);
    seeds = seeds.concat(extra);
  }
  const queue = seeds.filter((s) => !visited.has(s));
  // 断点续爬: 从库中重建 BFS 边界 —— 已作为依赖出现但尚未采集的包
  const { rows: frontier } = await pool.query(
    `SELECT DISTINCT d.dst_name AS name FROM deps d
     WHERE d.system=$1 AND NOT EXISTS
       (SELECT 1 FROM packages p WHERE p.system=d.system AND p.name=d.dst_name)`,
    [system]
  );
  frontier.forEach((r) => { if (!visited.has(r.name)) queue.push(r.name); });
  console.log(`[${system}] resume: ${visited.size} visited, queue ${queue.length} (+${frontier.length} from db frontier), target ${target}`);

  // 原子 flush: 四张表在单事务中提交, 崩溃时全部回滚, 不留半提交状态
  async function flush() {
    if (!pkgBuf.length && !verBuf.length && !depBuf.length && !stateBuf.length) return;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await mergeInto(client, 'packages',
        ['system', 'name', 'version_count', 'latest_version'], pkgBuf.splice(0));
      await mergeInto(client, 'package_versions',
        ['system', 'name', 'version', 'published_at', 'is_default', 'is_deprecated', 'deprecated_reason'],
        verBuf.splice(0));
      await mergeInto(client, 'deps',
        ['system', 'name', 'version', 'dst_name', 'requirement', 'kind'], depBuf.splice(0));
      const rows = stateBuf.splice(0);
      if (rows.length) {
        const values = [], params = [];
        rows.forEach((r, i) => {
          const b = i * 5;
          values.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},now())`);
          params.push(r.system, r.name, r.version, r.state, r.error);
        });
        await client.query(
          `INSERT INTO qwerty (system,name,version,state,error,crawled_at)
           VALUES ${values.join(',')}
           ON CONFLICT (system,name,version) DO UPDATE SET state=EXCLUDED.state, error=EXCLUDED.error`,
          params
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }
  let processed = 0, errors = 0;
  const newPackages = [];
  const pkgBuf = [], verBuf = [], depBuf = [], stateBuf = [];
  const depSeen = new Set(); // (name,version,dst,kind) 去重, 同一响应内可能重复
  // 已知无法采集的包 (not_found / error), 跳过避免重复请求
  const { rows: deadRows } = await pool.query(
    "SELECT name FROM qwerty WHERE system=$1 AND state IN ('not_found','error')", [system]
  );
  const dead = new Set(deadRows.map((r) => r.name));

  // 周期性原子 flush (带锁, 防并发重复提交)
  let flushChain = Promise.resolve();
  function scheduleFlush() {
    flushChain = flushChain.then(flush).catch((e) => {
      console.error('[flush error]', e.message);
    });
  }

  async function processOne(name) {
    visited.add(name);
    try {
      const { pkg, target: ver } = await fetchPackage(system, name);
      if (!pkg) {
        stateBuf.push({ system, name, version: '', state: 'not_found', error: null });
        return;
      }
      const versions = pkg.versions || [];
      pkgBuf.push({
        system, name,
        version_count: versions.length,
        latest_version: ver || null,
      });
      for (const v of versions) {
        verBuf.push({
          system, name, version: v.versionKey.version,
          published_at: v.publishedAt || null,
          is_default: v.isDefault || false,
          is_deprecated: v.isDeprecated || false,
          deprecated_reason: v.deprecatedReason || '',
        });
      }
      if (ver) {
        const req = await fetchRequirements(system, name, ver);
        if (req === null) {
          // 版本存在但 requirements 不可得 (404 等)
          stateBuf.push({ system, name, version: ver, state: 'no_requirements', error: null });
        }
        let edgeCount = 0;
        const addEdge = (dst, requirement, kind) => {
          const key = `${name}|${ver}|${dst}|${kind}`;
          if (depSeen.has(key)) return;
          depSeen.add(key);
          depBuf.push({ system, name, version: ver, dst_name: dst, requirement: requirement || '', kind });
          edgeCount++;
          if (!visited.has(dst) && dead.has(dst) === false) {
            if (newPackages.indexOf(dst) === -1) newPackages.push(dst);
          }
        };
        if (req && req.npm) {
          for (const [group, kind] of Object.entries(KIND_MAP)) {
            const list = req.npm[group] && req.npm[group].dependencies;
            if (!list) continue;
            for (const d of list) addEdge(d.name, d.requirement, kind);
          }
        }
        if (req && req.pypi) {
          for (const d of req.pypi.dependencies || []) {
            const kind = d.extras ? `extra:${d.extras}` : 'runtime';
            addEdge(d.projectName, d.versionSpecifier, kind);
          }
        }
        if (req !== null) {
          stateBuf.push({ system, name, version: ver, state: edgeCount ? 'fetched' : 'no_deps', error: null });
        }
        // (req === null 时已在上方写入 no_requirements 状态)
      }
      processed++;
      if (processed % 500 === 0) scheduleFlush();
      if (processed % 100 === 0) {
        console.log(`[${system}] ${processed}/${target} queue=${queue.length} errors=${errors}`);
      }
    } catch (e) {
      errors++;
      stateBuf.push({ system, name, version: '', state: 'error', error: String(e.message).slice(0, 200) });
    }
  }

  // 并发 worker 池: queue 优先, 空了立即消费 newPackages;
  // 全部空闲且无新包时才退出
  let busy = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function worker() {
    for (;;) {
      if (processed + errors >= target) return;
      let name = queue.shift();
      if (name === undefined) name = newPackages.shift();
      if (name === undefined) {
        if (busy > 0) { await sleep(50); continue; }
        return;
      }
      if (visited.has(name) || dead.has(name)) continue;
      busy++;
      await processOne(name);
      busy--;
    }
  }
  await Promise.all(Array.from({ length: config.concurrency }, worker));
  await flushChain;
  await flush();
  console.log(`[${system}] done: processed=${processed} errors=${errors} visited=${visited.size}`);
}

async function main() {
  const pilot = process.argv.includes('--pilot');
  await initSchema();
  const target = pilot ? config.pilotTarget : undefined;
  for (const system of Object.keys(config.seeds)) {
    await collectSystem(system, pilot ? Math.ceil(target / Object.keys(config.seeds).length) : config.targets[system]);
  }
  for (const s of jsonlStreams.values()) s.end();
  await pool.end();
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
