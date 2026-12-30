'use strict';
// fuzz 批量驱动: 依次运行各 harness (限时), 解析结果, 汇总 results/fuzz.json
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const FUZZ_ROOT = __dirname;
const RESULTS = path.resolve(FUZZ_ROOT, '..', 'results');
const TIME_PER_TARGET = parseInt(process.env.FUZZ_SECONDS || '120', 10);

const TARGETS = [
  { name: 'minimist@latest', harness: 'minimist.fuzz.js', corpus: 'minimist' },
  { name: 'minimist@1.2.0 (vulnerable)', harness: 'minimist-vuln.fuzz.js', corpus: 'minimist' },
  { name: 'js-yaml@latest', harness: 'js-yaml.fuzz.js', corpus: 'js-yaml' },
  { name: 'ajv@latest', harness: 'ajv.fuzz.js', corpus: 'ajv' },
];

const jazzerBin = path.join(FUZZ_ROOT, 'node_modules', '.bin', 'jazzer');
const out = { time: new Date().toISOString(), seconds_per_target: TIME_PER_TARGET, targets: [] };

for (const t of TARGETS) {
  console.log(`\n=== fuzz ${t.name} (${TIME_PER_TARGET}s) ===`);
  const args = [
    `harnesses/${t.harness}`,
    `--sync`, `--coverage=false`,
    `corpus/${t.corpus}`,
    `--`, // 此后为 libFuzzer 参数
    `-max_total_time=${TIME_PER_TARGET}`,
    `-rss_limit_mb=2048`,
    // 注意: libFuzzer 原生层用 ANSI API 读路径, 含中文的绝对路径会失败, 必须用相对路径
  ];
  const r = spawnSync(jazzerBin, args, {
    cwd: FUZZ_ROOT,
    encoding: 'utf8',
    timeout: (TIME_PER_TARGET + 60) * 1000,
    shell: process.platform === 'win32',
  });
  const output = (r.stdout || '') + (r.stderr || '');
  fs.writeFileSync(path.join(RESULTS, `fuzz.${t.harness}.log`), output);
  // Jazzer/libFuzzer 结果解析
  const execs = (output.match(/#(\d+)\s+(?:NEW|pulse|RELOAD|INITED|DONE)/g) || [])
    .map((m) => parseInt(m.slice(1), 10));
  const execCount = execs.length ? Math.max(...execs) : 0;
  const finding = /==\d+==\s*ERROR|Java Exception|Finding|CRASH|DEDUP_TOKEN/.test(output);
  const crashed = r.status !== 0;
  const entry = {
    target: t.name,
    exit_code: r.status,
    execs: execCount,
    finding: finding || crashed,
    signal: r.signal,
    log: `results/fuzz.${t.harness}.log`,
  };
  console.log(`exit=${r.status} execs=${execCount} finding=${entry.finding}`);
  out.targets.push(entry);
}

fs.mkdirSync(RESULTS, { recursive: true });
fs.writeFileSync(path.join(RESULTS, 'fuzz.json'), JSON.stringify(out, null, 1));
console.log('\nwrote results/fuzz.json');
