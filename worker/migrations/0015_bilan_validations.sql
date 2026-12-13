-- Dimension gaps of a shift's bilan closed by the operator, with a reason. One
-- row per (date, poste), as JSON ({ items: [{ key, motif }] }), last write wins
-- like the protection plates.
CREATE TABLE IF NOT EXISTS bilan_validations (
  date TEXT NOT NULL,
  poste TEXT NOT NULL,
  state_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (date, poste)
);
