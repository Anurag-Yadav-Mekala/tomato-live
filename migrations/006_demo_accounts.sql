-- Seeded demo accounts are kept apart from evaluation actors. Everyone else works with both.
ALTER TABLE users ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE AFTER is_eval;
UPDATE users SET is_demo = TRUE WHERE NOT is_eval AND email LIKE '%@demo.test';
