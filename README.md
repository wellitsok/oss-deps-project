# OSS 依赖关系挖掘与分析

课程大作业：开源软件包依赖关系挖掘、分析与安全验证。

- 数据源：Google deps.dev API v3（免费、无需注册）
- 技术栈：Node.js 22 + PostgreSQL 18 + ECharts（后期）
- 开题方案：见仓库上级目录《开题方案-开源软件包依赖关系分析与模糊测试.md》

## 结构

```
src/
  config.js      种子包 / 采集目标 / 并发与退避参数
  schema.sql     数据库表结构 (packages / package_versions / deps / crawl_state)
  db.js          连接池 + 幂等批量写入 (临时表 + ON CONFLICT)
  collector.js   BFS 滚雪球采集器 (限速 / 退避重试 / JSONL 缓存 / 断点续爬 / 原子批量提交)
data/
  *.jsonl        原始 API 响应缓存 (可重放, 不重复请求)
```

## 使用

```bash
npm install
npm run initdb            # 建表
node src/collector.js --pilot   # 试爬 ~1000 包
node src/collector.js            # 全量采集 (每生态 ~50000 包)
```

## 采集逻辑

1. 从种子包（npm/PyPI 高知名度包）出发，调用 deps.dev 取版本列表与最新稳定版本的依赖；
2. 沿依赖边 BFS 扩展，直到达到目标包数；
3. 每包写入：全部版本历史（含发布时间、弃用状态、许可、安全通告）+ 默认版本的依赖边（区分 runtime/dev/optional/peer）；
4. 断点续爬：重启时从数据库重建 BFS 边界，跳过已采集与已知失效的包；
5. 每 500 包原子提交一批（单事务），崩溃不留半提交状态。

## 当前进度

- [x] 试爬验证：1015 包（NPM 508 / PYPI 507），97,366 个版本，4,875 条依赖边，0 错误
- [ ] 全量采集
- [ ] RQ1-RQ4 分析（度分布 / PageRank / K-core / 演化 / 风险）
- [ ] RQ5 模糊测试（minimist / js-yaml / ajv，Jazzer.js）
- [ ] ECharts 可视化门户
