-- 运行错误 / 定时任务错误记录
-- 修复：src/index.ts 会写入 settings 表，但旧 migration 没有创建该表。
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_settings_updated ON settings(updated_at DESC);
