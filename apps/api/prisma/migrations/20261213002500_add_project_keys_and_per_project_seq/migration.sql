-- AlterTable
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "key" TEXT,
ADD COLUMN IF NOT EXISTS "nextSeq" INTEGER NOT NULL DEFAULT 1;

-- Backfill unique project keys per workspace and re-number tasks per project
DO $$
DECLARE
  proj RECORD;
  prefix_part TEXT;
  words TEXT[];
  base_key TEXT;
  candidate TEXT;
  suffix INT;
  seq_name TEXT;
BEGIN
  FOR proj IN
    SELECT "id", "workspaceId", "name"
    FROM "projects"
    WHERE "key" IS NULL OR "key" = ''
    ORDER BY "workspaceId" ASC, "createdAt" ASC, "id" ASC
  LOOP
    -- Split before em-dash / en-dash so subtitles do not inflate word count
    prefix_part := split_part(regexp_replace(proj."name", '[—–]', '|', 'g'), '|', 1);

    SELECT ARRAY(
      SELECT m[1]
      FROM regexp_matches(prefix_part, '([A-Za-z]+)', 'g') AS m
    ) INTO words;

    base_key := '';
    IF COALESCE(array_length(words, 1), 0) >= 3 THEN
      FOR i IN 1..LEAST(array_length(words, 1), 5) LOOP
        base_key := base_key || upper(left(words[i], 1));
      END LOOP;
    ELSIF COALESCE(array_length(words, 1), 0) >= 1 THEN
      base_key := upper(left(words[1], 3));
    END IF;

    IF length(base_key) < 2 THEN
      base_key := upper(left(regexp_replace(proj."name", '[^A-Za-z0-9]', '', 'g'), 3));
    END IF;
    IF length(base_key) < 2 THEN
      base_key := 'PRJ';
    END IF;

    candidate := left(base_key, 6);
    suffix := 2;
    WHILE EXISTS (
      SELECT 1
      FROM "projects" p2
      WHERE p2."workspaceId" = proj."workspaceId"
        AND p2."key" = candidate
        AND p2."id" <> proj."id"
    ) LOOP
      candidate := left(base_key, 6 - length(suffix::text)) || suffix::text;
      suffix := suffix + 1;
    END LOOP;

    UPDATE "projects"
    SET "key" = candidate
    WHERE "id" = proj."id";
  END LOOP;

  -- Re-number existing tasks per project starting at 1 (ordered by createdAt ASC, id ASC)
  WITH numbered AS (
    SELECT
      "id",
      ROW_NUMBER() OVER (PARTITION BY "projectId" ORDER BY "createdAt" ASC, "id" ASC)::integer AS new_seq
    FROM "tasks"
  )
  UPDATE "tasks" t
  SET "seqId" = n.new_seq
  FROM numbered n
  WHERE t."id" = n."id"
    AND t."seqId" IS DISTINCT FROM n.new_seq;

  -- Set each project's nextSeq counter to MAX(seqId) + 1
  UPDATE "projects" p
  SET "nextSeq" = COALESCE(
    (SELECT MAX(t."seqId") FROM "tasks" t WHERE t."projectId" = p."id"),
    0
  ) + 1;

  -- Advance Postgres serial sequence safely for backwards compatibility
  seq_name := pg_get_serial_sequence('tasks', 'seqId');
  IF seq_name IS NOT NULL THEN
    PERFORM setval(seq_name, GREATEST((SELECT COALESCE(MAX("seqId"), 0) FROM "tasks"), 1));
  END IF;
END $$;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "projects_workspaceId_key_key" ON "projects"("workspaceId", "key");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "tasks_projectId_seqId_idx" ON "tasks"("projectId", "seqId");
