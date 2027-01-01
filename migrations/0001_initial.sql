-- UAS Dharwad Online Answer Sheet Valuation POC
-- Initial D1 Schema (SQLite)

PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mobile TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('moderator', 'scan_team', 'valuator', 'reviewer')),
  pin_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
  must_change_pin INTEGER NOT NULL DEFAULT 1 CHECK (must_change_pin IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

CREATE TABLE login_rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);

CREATE TABLE papers (
  id TEXT PRIMARY KEY,
  year TEXT NOT NULL,
  programme TEXT NOT NULL,
  specialisation TEXT NOT NULL DEFAULT '',
  semester TEXT NOT NULL,
  subject_code TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  max_half_marks INTEGER NOT NULL CHECK (max_half_marks > 0),
  expected_booklet_count INTEGER NOT NULL DEFAULT 0 CHECK (expected_booklet_count >= 0),
  min_seconds INTEGER NOT NULL DEFAULT 180 CHECK (min_seconds >= 0),
  annotate_on INTEGER NOT NULL DEFAULT 1 CHECK (annotate_on IN (0, 1)),
  comment_on INTEGER NOT NULL DEFAULT 1 CHECK (comment_on IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'locked', 'released', 'published')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (year, programme, specialisation, semester, subject_code)
);

CREATE TABLE paper_sections (
  id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  answer_any_n INTEGER CHECK (answer_any_n IS NULL OR answer_any_n >= 1),
  sort_order INTEGER NOT NULL
);

CREATE INDEX idx_sections_paper ON paper_sections(paper_id, sort_order);

CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  section_id TEXT NOT NULL REFERENCES paper_sections(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES questions(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  max_half_marks INTEGER NOT NULL CHECK (max_half_marks >= 0),
  text TEXT NOT NULL DEFAULT '',
  short_answer TEXT NOT NULL DEFAULT '',
  paper_page INTEGER,
  key_page INTEGER,
  sort_order INTEGER NOT NULL
);

CREATE INDEX idx_questions_paper ON questions(paper_id, section_id, sort_order);
CREATE INDEX idx_questions_parent ON questions(parent_id);

CREATE TABLE paper_files (
  id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('question_paper', 'answer_key')),
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (paper_id, kind)
);

CREATE TABLE scan_assignments (
  id TEXT PRIMARY KEY,
  year TEXT NOT NULL,
  programme TEXT NOT NULL,
  semester TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (year, programme, semester, user_id)
);

CREATE INDEX idx_scan_assignments_user ON scan_assignments(user_id);

CREATE TABLE reviewer_maps (
  id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  valuator_id TEXT NOT NULL REFERENCES users(id),
  reviewer_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (paper_id, valuator_id)
);

CREATE INDEX idx_reviewer_maps_reviewer ON reviewer_maps(paper_id, reviewer_id);

CREATE TABLE students (
  id TEXT PRIMARY KEY,
  register_no TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  programme TEXT NOT NULL DEFAULT '',
  semester TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE booklets (
  id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL REFERENCES papers(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  dummy_code TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'uploaded' CHECK (
    state IN (
      'uploaded',
      'ready',
      'assigned',
      'in_progress',
      'rescan_requested',
      'submitted',
      'under_review',
      'approved',
      'revaluation',
      'published'
    )
  ),
  valuator_id TEXT REFERENCES users(id),
  reviewer_id TEXT REFERENCES users(id),
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  original_pdf_r2_key TEXT NOT NULL,
  page_count INTEGER NOT NULL CHECK (page_count >= 1 AND page_count <= 20),
  active_seconds INTEGER NOT NULL DEFAULT 0,
  last_heartbeat_at TEXT,
  last_session_id TEXT,
  total_half_marks INTEGER NOT NULL DEFAULT 0,
  row_version INTEGER NOT NULL DEFAULT 1,
  assigned_at TEXT,
  submitted_at TEXT,
  approved_at TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (paper_id, student_id)
);

CREATE INDEX idx_booklets_paper_state ON booklets(paper_id, state);
CREATE INDEX idx_booklets_valuator ON booklets(valuator_id);
CREATE INDEX idx_booklets_reviewer ON booklets(reviewer_id);

CREATE TABLE booklet_pdf_versions (
  id TEXT PRIMARY KEY,
  booklet_id TEXT NOT NULL REFERENCES booklets(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (booklet_id, version)
);

CREATE TABLE booklet_pages (
  id TEXT PRIMARY KEY,
  booklet_id TEXT NOT NULL REFERENCES booklets(id) ON DELETE CASCADE,
  page_no INTEGER NOT NULL CHECK (page_no >= 1 AND page_no <= 20),
  version INTEGER NOT NULL DEFAULT 1,
  r2_key TEXT NOT NULL,
  is_cover INTEGER NOT NULL DEFAULT 0 CHECK (is_cover IN (0, 1)),
  current INTEGER NOT NULL DEFAULT 1 CHECK (current IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (booklet_id, page_no, version)
);

CREATE INDEX idx_booklet_pages_current ON booklet_pages(booklet_id, current, page_no);

CREATE TABLE page_views (
  id TEXT PRIMARY KEY,
  booklet_id TEXT NOT NULL REFERENCES booklets(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL REFERENCES booklet_pages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  viewed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (page_id, user_id)
);

CREATE TABLE marks (
  id TEXT PRIMARY KEY,
  booklet_id TEXT NOT NULL REFERENCES booklets(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id),
  half_marks INTEGER,
  not_answered INTEGER NOT NULL DEFAULT 0 CHECK (not_answered IN (0, 1)),
  start_page INTEGER,
  page_order INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (booklet_id, question_id)
);

CREATE TABLE mark_history (
  id TEXT PRIMARY KEY,
  mark_id TEXT NOT NULL REFERENCES marks(id) ON DELETE CASCADE,
  booklet_id TEXT NOT NULL REFERENCES booklets(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id),
  old_half_marks INTEGER,
  old_not_answered INTEGER,
  new_half_marks INTEGER,
  new_not_answered INTEGER NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_mark_history_booklet ON mark_history(booklet_id, created_at);

CREATE TABLE annotations (
  id TEXT PRIMARY KEY,
  booklet_id TEXT NOT NULL REFERENCES booklets(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL REFERENCES booklet_pages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (page_id, user_id)
);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  booklet_id TEXT NOT NULL REFERENCES booklets(id) ON DELETE CASCADE,
  page_id TEXT REFERENCES booklet_pages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'page' CHECK (kind IN ('page', 'return')),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_comments_booklet ON comments(booklet_id, created_at);

CREATE TABLE rescan_requests (
  id TEXT PRIMARY KEY,
  booklet_id TEXT NOT NULL REFERENCES booklets(id) ON DELETE CASCADE,
  pages_json TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('blurred', 'cut_off', 'missing', 'wrong_booklet', 'other')),
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  raised_by TEXT NOT NULL REFERENCES users(id),
  resolved_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolved_at TEXT
);

CREATE INDEX idx_rescan_status ON rescan_requests(status, created_at);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  booklet_id TEXT REFERENCES booklets(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_notifications_user_unread ON notifications(user_id, read_at, created_at);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id, created_at);
CREATE INDEX idx_audit_user ON audit_log(user_id, created_at);
