-- PROWEB CRM schema (SPEC §3). Applied idempotently on start.

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin','manager','teacher','student')),
  full_name     TEXT NOT NULL,
  phone         TEXT,
  is_active     INTEGER NOT NULL DEFAULT 1,
  pw_version    INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL
);


CREATE TABLE IF NOT EXISTS api_tokens (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  last_used_at TEXT,
  revoked_at   TEXT,
  created_at   TEXT NOT NULL,
  expires_at   TEXT
);

CREATE TABLE IF NOT EXISTS courses (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL UNIQUE,
  description     TEXT NOT NULL DEFAULT '',
  monthly_price   INTEGER NOT NULL CHECK (monthly_price >= 0),
  duration_months INTEGER NOT NULL DEFAULT 6 CHECK (duration_months > 0),
  is_active       INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS classrooms (
  id       INTEGER PRIMARY KEY,
  name     TEXT NOT NULL UNIQUE,
  capacity INTEGER NOT NULL DEFAULT 15 CHECK (capacity > 0)
);

CREATE TABLE IF NOT EXISTS groups (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  course_id    INTEGER NOT NULL REFERENCES courses(id),
  teacher_id   INTEGER NOT NULL REFERENCES users(id),
  classroom_id INTEGER NOT NULL REFERENCES classrooms(id),
  days         TEXT NOT NULL,
  start_time   TEXT NOT NULL,
  end_time     TEXT NOT NULL,
  start_date   TEXT NOT NULL,
  end_date     TEXT,
  capacity     INTEGER NOT NULL DEFAULT 15 CHECK (capacity > 0),
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','finished')),
  created_at   TEXT NOT NULL,
  CHECK (end_time > start_time)
);

CREATE TABLE IF NOT EXISTS students (
  id           INTEGER PRIMARY KEY,
  full_name    TEXT NOT NULL,
  phone        TEXT NOT NULL,
  phone_norm   TEXT NOT NULL,
  email        TEXT,
  birth_date   TEXT,
  parent_name  TEXT,
  parent_phone TEXT,
  user_id      INTEGER UNIQUE REFERENCES users(id),
  notes        TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_students_phone ON students(phone_norm);

CREATE TABLE IF NOT EXISTS leads (
  id          INTEGER PRIMARY KEY,
  full_name   TEXT NOT NULL,
  phone       TEXT NOT NULL,
  phone_norm  TEXT NOT NULL,
  email       TEXT,
  course_id   INTEGER REFERENCES courses(id),
  source      TEXT NOT NULL DEFAULT 'manual',
  stage       TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new','contacted','trial','paid','lost')),
  manager_id  INTEGER REFERENCES users(id),
  student_id  INTEGER UNIQUE REFERENCES students(id),
  lost_reason TEXT,
  comment     TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leads_stage ON leads(stage);
CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(created_at);

CREATE TABLE IF NOT EXISTS lead_events (
  id         INTEGER PRIMARY KEY,
  lead_id    INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id),
  type       TEXT NOT NULL CHECK (type IN ('created','stage','note','converted')),
  from_stage TEXT,
  to_stage   TEXT,
  text       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS enrollments (
  id         INTEGER PRIMARY KEY,
  group_id   INTEGER NOT NULL REFERENCES groups(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','left')),
  joined_at  TEXT NOT NULL,
  left_at    TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollment_active ON enrollments(group_id, student_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS lessons (
  id         INTEGER PRIMARY KEY,
  group_id   INTEGER NOT NULL REFERENCES groups(id),
  date       TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (group_id, date)
);

CREATE TABLE IF NOT EXISTS attendance (
  id         INTEGER PRIMARY KEY,
  lesson_id  INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  status     TEXT NOT NULL CHECK (status IN ('present','absent','excused')),
  marked_by  INTEGER REFERENCES users(id),
  marked_at  TEXT NOT NULL,
  UNIQUE (lesson_id, student_id)
);

CREATE TABLE IF NOT EXISTS charges (
  id            INTEGER PRIMARY KEY,
  student_id    INTEGER NOT NULL REFERENCES students(id),
  enrollment_id INTEGER REFERENCES enrollments(id),
  period        TEXT NOT NULL,
  amount        INTEGER NOT NULL CHECK (amount > 0),
  description   TEXT NOT NULL DEFAULT '',
  created_by    INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL,
  voided_at     TEXT,
  voided_by     INTEGER REFERENCES users(id),
  void_reason   TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_charge_enrollment_period ON charges(enrollment_id, period)
  WHERE enrollment_id IS NOT NULL AND voided_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_charges_student ON charges(student_id);

CREATE TABLE IF NOT EXISTS payments (
  id              INTEGER PRIMARY KEY,
  student_id      INTEGER NOT NULL REFERENCES students(id),
  amount          INTEGER NOT NULL CHECK (amount > 0),
  method          TEXT NOT NULL CHECK (method IN ('cash','card','transfer')),
  paid_at         TEXT NOT NULL,
  comment         TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE,
  created_by      INTEGER REFERENCES users(id),
  created_at      TEXT NOT NULL,
  voided_at       TEXT,
  voided_by       INTEGER REFERENCES users(id),
  void_reason     TEXT
);
CREATE INDEX IF NOT EXISTS idx_payments_student ON payments(student_id);
CREATE INDEX IF NOT EXISTS idx_payments_paid_at ON payments(paid_at);

CREATE TABLE IF NOT EXISTS kb_documents (
  id           INTEGER PRIMARY KEY,
  title        TEXT NOT NULL,
  filename     TEXT NOT NULL,
  content      TEXT NOT NULL,
  is_published INTEGER NOT NULL DEFAULT 1,
  version      INTEGER NOT NULL DEFAULT 1,
  uploaded_by  INTEGER REFERENCES users(id),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kb_chunks (
  id          INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
  idx         INTEGER NOT NULL,
  heading     TEXT NOT NULL DEFAULT '',
  text        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS parents (
  id                   INTEGER PRIMARY KEY,
  student_id           INTEGER NOT NULL REFERENCES students(id),
  full_name            TEXT NOT NULL,
  phone                TEXT,
  telegram_chat_id     TEXT,
  link_code            TEXT UNIQUE,
  link_code_expires_at TEXT,
  linked_at            TEXT,
  created_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY,
  parent_id  INTEGER NOT NULL REFERENCES parents(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  created_at TEXT NOT NULL,
  sent_at    TEXT
);

CREATE TABLE IF NOT EXISTS ai_logs (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id),
  channel    TEXT NOT NULL CHECK (channel IN ('assistant','consultant')),
  question   TEXT NOT NULL,
  tools      TEXT NOT NULL DEFAULT '',
  denied     INTEGER NOT NULL DEFAULT 0,
  mode       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id),
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  INTEGER,
  details    TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

-- Rate limit counters shared by every serverless instance (key = SHA-256, at = epoch ms)
CREATE TABLE IF NOT EXISTS rate_hits (
  id  INTEGER PRIMARY KEY,
  key TEXT NOT NULL,
  at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_hits ON rate_hits(key, at);

-- Logged-out sessions; a row is needed only while a copied cookie could still be valid
CREATE TABLE IF NOT EXISTS revoked_sessions (
  sid        TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
