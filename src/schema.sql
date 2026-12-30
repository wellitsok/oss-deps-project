-- 开源软件包依赖关系挖掘与分析 —— 数据库 schema
-- 库: cms  (PostgreSQL 18)

CREATE TABLE IF NOT EXISTS packages (
  system         TEXT NOT NULL,              -- NPM / PYPI
  name           TEXT NOT NULL,
  version_count  INTEGER,
  latest_version TEXT,
  first_seen_at  TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (system, name)
);

CREATE TABLE IF NOT EXISTS package_versions (
  system            TEXT NOT NULL,
  name              TEXT NOT NULL,
  version           TEXT NOT NULL,
  published_at      TIMESTAMPTZ,
  is_default        BOOLEAN,
  is_deprecated     BOOLEAN,
  deprecated_reason TEXT,
  licenses          TEXT[],
  advisories        TEXT[],
  PRIMARY KEY (system, name, version)
);

-- 依赖边: 源包 src 的某个版本 依赖 目标包 dst (requirement 为版本约束)
CREATE TABLE IF NOT EXISTS deps (
  system      TEXT NOT NULL,
  name        TEXT NOT NULL,
  version     TEXT NOT NULL,
  dst_name    TEXT NOT NULL,
  requirement TEXT,
  kind        TEXT NOT NULL DEFAULT 'runtime', -- runtime/dev/optional/peer
  PRIMARY KEY (system, name, version, dst_name, kind)
);

-- 采集状态实体 qwerty: 已解析依赖的 (包,版本) —— BFS 覆盖标记
-- (按课程要求, 项目中的实体名称设置为 qwerty)
CREATE TABLE IF NOT EXISTS qwerty (
  system     TEXT NOT NULL,
  name       TEXT NOT NULL,
  version    TEXT NOT NULL,
  state      TEXT NOT NULL,                  -- fetched / no_deps / error
  error      TEXT,
  crawled_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (system, name, version)
);

CREATE INDEX IF NOT EXISTS idx_deps_dst   ON deps (system, dst_name);
CREATE INDEX IF NOT EXISTS idx_deps_src   ON deps (system, name);
CREATE INDEX IF NOT EXISTS idx_pv_pub     ON package_versions (system, published_at);
