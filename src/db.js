const path = require('path');
const fs = require('fs');

const DEFAULT_SETTINGS = {
  ai_provider: 'gemini',
  claude_api_key: '',
  claude_model: 'claude-sonnet-4-20250514',
  gemini_api_key: '',
  gemini_model: 'gemini-3.6-flash',
  openai_api_key: '',
  openai_model: 'gpt-4o-mini',
  sender_name: 'Danny',
  ig_display_name: 'Daniel Olaoluwa | Video Editor',
  core_offer:
    'I help podcasters and personal brands turn their episodes and talks into high-retention short-form clips for IG Reels, without spending hours editing themselves.',
  portfolio_url:
    'https://drive.google.com/drive/folders/1J05idN664kZynY5OCyCDBAYUlDPoQ7wj',
  daily_dm_limit: '15',
};

let sqliteDb = null;

function getSqliteDb() {
  if (sqliteDb) return sqliteDb;
  const { DatabaseSync } = require('node:sqlite');
  const DATA_DIR = path.join(__dirname, '..', 'data');
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const DB_PATH = path.join(DATA_DIR, 'outreach.db');
  const db = new DatabaseSync(DB_PATH);

  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      handle TEXT UNIQUE NOT NULL,
      display_name TEXT DEFAULT '',
      profile_url TEXT DEFAULT '',
      account_type TEXT DEFAULT 'podcast',
      niche TEXT DEFAULT '',
      followers INTEGER,
      posting_frequency TEXT DEFAULT '',
      bio TEXT DEFAULT '',
      recent_content_notes TEXT DEFAULT '',
      source TEXT DEFAULT 'manual',
      source_context TEXT DEFAULT '',
      person_group_id TEXT,
      status TEXT DEFAULT 'new',
      is_outreach INTEGER DEFAULT 1,
      warmup_followed INTEGER DEFAULT 0,
      warmup_liked INTEGER DEFAULT 0,
      warmup_commented INTEGER DEFAULT 0,
      touch_stage INTEGER DEFAULT 0,
      first_contacted_at TEXT,
      last_contacted_at TEXT,
      next_followup_at TEXT,
      draft_day0 TEXT DEFAULT '',
      draft_day3 TEXT DEFAULT '',
      draft_day7 TEXT DEFAULT '',
      draft_day14 TEXT DEFAULT '',
      ai_gap_analysis TEXT DEFAULT '',
      ai_fit_score INTEGER,
      notes TEXT DEFAULT '',
      last_reply_snippet TEXT DEFAULT '',
      ig_thread_id TEXT,
      owner_name TEXT DEFAULT 'Danny',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
    CREATE INDEX IF NOT EXISTS idx_leads_followup ON leads(next_followup_at);
    CREATE INDEX IF NOT EXISTS idx_leads_person_group ON leads(person_group_id);
    CREATE INDEX IF NOT EXISTS idx_leads_outreach ON leads(is_outreach);

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      direction TEXT NOT NULL,
      touch_number INTEGER,
      body TEXT DEFAULT '',
      sent_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_lead ON messages(lead_id);
    CREATE INDEX IF NOT EXISTS idx_messages_sent_at ON messages(sent_at);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Safe migration for existing local DBs missing owner_name
  const cols = db.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
  if (!cols.includes('owner_name')) {
    db.exec("ALTER TABLE leads ADD COLUMN owner_name TEXT DEFAULT 'Danny'");
  }

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(k, v);
  }

  sqliteDb = db;
  return sqliteDb;
}

function normalizeHandle(raw) {
  if (!raw) return '';
  let h = String(raw).trim().toLowerCase();
  h = h.replace(/^https?:\/\/(www\.)?instagram\.com\//, '');
  h = h.replace(/^@/, '');
  h = h.split(/[/?#]/)[0];
  return h.trim();
}

function addDaysISO(dateStr, days) {
  const d = dateStr ? new Date(dateStr) : new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

module.exports = {
  DEFAULT_SETTINGS,
  getSqliteDb,
  normalizeHandle,
  addDaysISO,
  todayISO,
};
