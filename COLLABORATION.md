# 团队协作与 GitHub 提交说明

> 课程要求：源程序提交到 GitHub，由**组长创建仓库并邀请组员加入**，共同提交；团队协作与工作量通过提交信息衡量。

## 组长操作（一次性）

```bash
# 1. 在 GitHub 网页上新建空仓库 (如: oss-deps-analysis)，不要勾选自动生成 README
# 2. 本地关联并推送
git remote add origin https://github.com/<组长用户名>/oss-deps-analysis.git
git push -u origin main
# 3. GitHub 仓库 Settings → Collaborators → 邀请全部组员
```

## 组员操作

```bash
git clone https://github.com/<组长用户名>/oss-deps-analysis.git
# 完成各自任务后:
git add <改动文件>
git commit -m "feat(模块): 简要说明做了什么"   # 提交信息必须清晰, 这是工作量凭证
git push origin main
```

## 提交信息规范

- 格式：`类型(范围): 描述`，类型取 `feat / fix / docs / test / refactor / data`
- 示例：
  - `feat(collector): 支持 PyPI 生态 requirements 解析`
  - `fix(analyzer): 修复 PageRank 悬挂节点质量分配`
  - `docs(report): 补充 RQ4 风险分析章节`
  - `test(fuzz): 新增 ajv harness 的 JSON Schema 语料`
- **每位组员的每个工作单元都应单独提交**，避免一次性大提交（老师按提交记录评分）。

## 每人可认领的模块建议

| 模块 | 目录 | 可做的事 |
|---|---|---|
| 数据采集 | `src/collector.js` `src/seedexpander.js` | 扩大采集规模、增加 Maven/Go 生态 |
| 分析算法 | `src/analyze.js` | 增加社区发现、粒度更细的演化分析 |
| 可视化 | `public/index.html` | 新增图表页、美化交互 |
| 模糊测试 | `fuzz/` `fuzz-python/` | 新增 harness、延长 fuzz 时间、提交发现的 bug |
| 静态分析 | `static-analysis/` | 分析更多项目、增加 z3-solver 验证 |
| 文档 | `报告` `README` | 各章节撰写与润色 |
