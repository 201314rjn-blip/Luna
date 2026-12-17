BEGIN;
CREATE TABLE IF NOT EXISTS conversations (
    id bigint PRIMARY KEY,
    owner_id integer REFERENCES accounts(id) NOT NULL,
    custom_title text,
    pinned_at timestamptz,
    deleted_at timestamptz,
    revision integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS conversation_owner ON conversations(owner_id) WHERE deleted_at IS NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS conversation_id bigint REFERENCES conversations(id);
CREATE INDEX IF NOT EXISTS task_conversation ON tasks(conversation_id);
-- Legacy shared records have no creator. Never guess between several accounts.
DO $$
BEGIN
 IF (SELECT count(*) FROM accounts)=1 AND EXISTS (SELECT FROM tasks WHERE conversation_id IS NULL) THEN
    INSERT INTO conversations(id,owner_id)
      SELECT t.id,a.id FROM tasks t CROSS JOIN accounts a
      WHERE t.conversation_id IS NULL AND t.body->>'previous' IS NULL
      ON CONFLICT DO NOTHING;
    WITH RECURSIVE tree(id,root) AS (
      SELECT id,id FROM conversations
      UNION ALL
      SELECT t.id,p.root FROM tasks t JOIN tree p ON (t.body->>'previous')::bigint=p.id
        WHERE t.conversation_id IS NULL AND t.id>p.id
    )
    UPDATE tasks t SET conversation_id=tree.root FROM tree WHERE t.id=tree.id AND t.conversation_id IS NULL;
 END IF;
END $$;
COMMIT;