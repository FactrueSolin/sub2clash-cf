-- 对应 Go 版 gorm AutoMigrate 的 short_links 表（docs/refactor-cloudflare-workers.md §4.4）。
-- config 存 ConvertConfig 的 JSON（gorm serializer:json 的等价物）。
CREATE TABLE IF NOT EXISTS short_links (
  id                TEXT PRIMARY KEY,
  config            TEXT NOT NULL,
  password          TEXT NOT NULL DEFAULT '',
  last_request_time INTEGER NOT NULL DEFAULT 0
);
