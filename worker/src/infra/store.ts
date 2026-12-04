// 对应 Go common/database/database.go（gorm + glebarez/sqlite）。
//
// 存储选型 D1（docs/refactor-cloudflare-workers.md §4.4/§5.1）：5 条 gorm 操作
// 原样对应，强一致 + 主键唯一约束完整保留 SQLite 语义。
// schema 见 migrations/0001_init.sql。

export interface ShortLinkRecord {
  id: string;
  config: string; // ConvertConfig 的 JSON（gorm serializer:json 的等价物）
  password: string;
  last_request_time: number;
}

export type ShortLinkUpdateField = 'config' | 'last_request_time';

export interface ShortLinkStore {
  findByID(id: string): Promise<ShortLinkRecord | null>;
  create(rec: ShortLinkRecord): Promise<void>;
  /** 对应 Go UpdataShortLink（保留原拼写）：只更新指定列。 */
  update(id: string, field: ShortLinkUpdateField, value: string | number): Promise<void>;
  exists(id: string): Promise<boolean>;
  delete(id: string): Promise<void>;
}

/** 对应 Go Database 的 5 个方法；列名白名单化（Go 版调用点只有 config/last_request_time）。 */
export function createD1Store(db: D1Database): ShortLinkStore {
  const findByID = async (id: string): Promise<ShortLinkRecord | null> => {
    const row = await db
      .prepare('SELECT id, config, password, last_request_time FROM short_links WHERE id = ? LIMIT 1')
      .bind(id)
      .first<ShortLinkRecord>();
    return row ?? null;
  };

  return {
    findByID,
    async create(rec) {
      await db
        .prepare('INSERT INTO short_links (id, config, password, last_request_time) VALUES (?, ?, ?, ?)')
        .bind(rec.id, rec.config, rec.password, rec.last_request_time)
        .run();
    },
    async update(id, field, value) {
      const column = field === 'config' ? 'config' : 'last_request_time';
      await db.prepare(`UPDATE short_links SET ${column} = ? WHERE id = ?`).bind(value, id).run();
    },
    async exists(id) {
      const rec = await findByID(id);
      return rec !== null;
    },
    async delete(id) {
      await db.prepare('DELETE FROM short_links WHERE id = ?').bind(id).run();
    },
  };
}
