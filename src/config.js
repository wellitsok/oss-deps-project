'use strict';
// 全局配置
module.exports = {
  db: {
    host: 'localhost',
    port: 5432,
    user: 'postgres',
    password: 'postgres',
    database: 'cms',
  },
  // 采集目标: 每个生态解析依赖的包数量上限 (与种子文件规模匹配)
  targets: { NPM: 40000, PYPI: 40000 },
  // 试爬规模 (node src/collector.js --pilot)
  pilotTarget: 1000,
  // 种子包 (npm 按下载量 / PyPI 按知名度)
  seeds: {
    NPM: [
      'lodash', 'express', 'request', 'axios', 'react', 'vue', 'async',
      'chalk', 'commander', 'debug', 'moment', 'underscore', 'typescript',
      'webpack', 'babel-core', 'eslint', 'jest', 'mocha', 'rimraf', 'glob',
      'minimist', 'js-yaml', 'ajv', 'yargs', 'rimraf', 'semver', 'qs',
      'bluebird', 'rxjs', 'redux', 'socket.io', 'ws', 'node-fetch', 'got',
      'fs-extra', 'mkdirp', 'uuid', 'classnames', 'prop-types', 'core-js',
    ],
    PYPI: [
      'requests', 'numpy', 'flask', 'django', 'pandas', 'scipy', 'matplotlib',
      'boto3', 'click', 'pyyaml', 'six', 'certifi', 'idna', 'urllib3',
      'setuptools', 'pip', 'wheel', 'cryptography', 'sqlalchemy', 'pytest',
      'aiohttp', 'httpx', 'fastapi', 'pydantic', 'tqdm', 'pillow', 'rsa',
    ],
  },
  // 每个包只采集这个数量的"默认版本"的依赖 (取最新非弃用版本)
  concurrency: 8,
  requestTimeoutMs: 15000,
  // 429/5xx 退避
  backoffBaseMs: 1000,
  backoffMaxMs: 30000,
  dataDir: 'data',
  // 原始响应 JSONL 缓存 (调试用, 全量采集建议关闭以节省磁盘)
  cacheRaw: false,
};
