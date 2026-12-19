// ترحيلات قاعدة البيانات: كل تعديل بيتسجل بمعرّف وبيتطبق مرة واحدة،
// واللي اتطبق بيتسجل في schema_migrations. أي تعديل جديد بيتضاف في الآخر.

export const MIGRATIONS = [
  {
    id: '001-core',
    statements: [
      `CREATE TABLE users (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        public_id     TEXT NOT NULL UNIQUE,
        name          TEXT NOT NULL,
        email         TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at    TEXT NOT NULL
      )`,
      `CREATE TABLE sessions (
        token      TEXT PRIMARY KEY,
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      )`,
      `CREATE TABLE districts (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        code           TEXT NOT NULL UNIQUE,
        name           TEXT NOT NULL,
        city           TEXT NOT NULL,
        per_night      INTEGER NOT NULL DEFAULT 1,
        coordinator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at     TEXT NOT NULL
      )`,
      `CREATE TABLE pharmacies (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        district_id INTEGER NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        area        TEXT NOT NULL DEFAULT '',
        phone_note  TEXT NOT NULL DEFAULT '',
        weight      INTEGER NOT NULL DEFAULT 1,
        carry       REAL NOT NULL DEFAULT 0,
        status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'removed')),
        owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at  TEXT NOT NULL,
        UNIQUE (district_id, name)
      )`,
      `CREATE TABLE blackouts (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
        date        TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        UNIQUE (pharmacy_id, date)
      )`,
      `CREATE TABLE rotations (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        district_id INTEGER NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
        month       TEXT NOT NULL,
        drawn_at    TEXT NOT NULL,
        proof       TEXT NOT NULL,
        snapshot    TEXT NOT NULL,
        UNIQUE (district_id, month)
      )`,
      `CREATE TABLE nights (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        district_id INTEGER NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
        month       TEXT NOT NULL,
        date        TEXT NOT NULL,
        slot        INTEGER NOT NULL,
        pharmacy_id INTEGER REFERENCES pharmacies(id) ON DELETE SET NULL,
        confirmed_at TEXT,
        confirmed_by INTEGER,
        UNIQUE (district_id, date, slot)
      )`,
      `CREATE TABLE swaps (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        district_id      INTEGER NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
        night_id         INTEGER NOT NULL REFERENCES nights(id) ON DELETE CASCADE,
        offered_night_id INTEGER REFERENCES nights(id) ON DELETE SET NULL,
        from_pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
        to_pharmacy_id   INTEGER NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
        status           TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'refused')),
        reason           TEXT NOT NULL DEFAULT '',
        created_at       TEXT NOT NULL,
        decided_at       TEXT
      )`,
      'CREATE INDEX idx_pharmacies_district ON pharmacies(district_id, status)',
      'CREATE INDEX idx_nights_district_month ON nights(district_id, month)',
      'CREATE INDEX idx_blackouts_pharmacy ON blackouts(pharmacy_id)',
      'CREATE INDEX idx_swaps_district ON swaps(district_id, status)',
    ],
  },
];

export async function migrate(client, { log = () => {} } = {}) {
  await client.execute(
    'CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)'
  );
  const done = await client.execute('SELECT id FROM schema_migrations');
  const applied = new Set(done.rows.map((row) => row.id));
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    await client.batch(
      [
        ...migration.statements.map((sql) => ({ sql, args: [] })),
        {
          sql: 'INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)',
          args: [migration.id, new Date().toISOString()],
        },
      ],
      'write'
    );
    log(`applied migration ${migration.id}`);
  }
}

export async function appliedMigrations(client) {
  const result = await client.execute('SELECT id, applied_at FROM schema_migrations ORDER BY id');
  return result.rows;
}
