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
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 2 CHECK(priority BETWEEN 0 AND 3);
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
CREATE TABLE IF NOT EXISTS module_releases (
    module_id integer NOT NULL REFERENCES modules(id) CHECK(module_id >= 7),
    task_id bigint PRIMARY KEY REFERENCES tasks(id),
    version text NOT NULL CHECK(version <> ''),
    released_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Existing installations keyed releases by module. Keep the original rows.
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='module_releases'::regclass
             AND contype='p' AND pg_get_constraintdef(oid)='PRIMARY KEY (module_id)') THEN
   ALTER TABLE module_releases DROP CONSTRAINT module_releases_pkey,
      DROP CONSTRAINT module_releases_task_id_key, ADD PRIMARY KEY(task_id);
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS module_releases_by_module ON module_releases(module_id,released_at DESC);
-- task_id remains the stable public menu ID. active_id points to its production build.
ALTER TABLE module_releases ADD COLUMN IF NOT EXISTS active_id bigint REFERENCES tasks(id);
UPDATE module_releases SET active_id=task_id WHERE active_id IS NULL;
CREATE TABLE IF NOT EXISTS beta_pins (
 feature_id bigint PRIMARY KEY REFERENCES tasks(id),
 task_id bigint NOT NULL REFERENCES tasks(id),
 ticket text NOT NULL DEFAULT gen_random_uuid()::text
);
CREATE OR REPLACE VIEW active_module_releases AS
 SELECT r.module_id,r.task_id,r.version,r.released_at,
   coalesce(nullif(nullif(t.body#>>'{gate,label}',''),'功能 #'||r.task_id),
            nullif(t.body->>'feature_name',''),'功能 #'||r.task_id) AS label,
   t.id AS active_id,t.body#>>'{build,sha256}' AS digest
 FROM module_releases r JOIN tasks t ON t.id=r.active_id
 JOIN conversations c ON c.id=t.conversation_id
 WHERE c.deleted_at IS NULL AND t.body->>'status'='done'
 AND coalesce((t.body->>'feature')::bigint,t.id)=r.task_id
 AND t.body->>'published'='true' AND t.body->>'module_id'=r.module_id::text
 AND t.body#>>'{git,merged}'=r.version
 AND t.body#>>'{gate,module_id}'=r.module_id::text
 AND t.body#>>'{gate,commit}'=t.body#>>'{git,commit}'
 AND t.body#>>'{git,approved}'=t.body#>>'{git,commit}'
 AND t.body#>>'{git,rejected}'='false';
COMMIT;
