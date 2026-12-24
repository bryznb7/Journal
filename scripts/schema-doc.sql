\set QUIET on
\pset format unaligned
\pset tuples_only on
WITH tables AS (
    SELECT c.oid, c.relname AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'schema_migrations'
), lines AS (
    SELECT name, 1 AS part, 0 AS ord, '' AS key, E'\n### `' || name || E'`\n\n| Column | Type | Null | Default |\n| --- | --- | --- | --- |' AS line FROM tables
    UNION ALL
    SELECT t.name, 2, a.attnum, '', format('| `%s` | `%s` | %s | %s |', a.attname, format_type(a.atttypid, a.atttypmod),
        CASE WHEN a.attnotnull THEN 'no' ELSE 'yes' END,
        CASE WHEN a.attidentity <> '' THEN 'identity'
             WHEN d.adbin IS NULL THEN 'none'
             ELSE '`' || replace(pg_get_expr(d.adbin, d.adrelid), '|', '\|') || '`' END)
    FROM tables t JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    UNION ALL
    SELECT name, 3, 0, '', E'\nConstraints:\n' FROM tables t WHERE EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid = t.oid AND k.contype <> 'n')
    UNION ALL
    SELECT t.name, 4, position(k.contype::text IN 'pufcx'), k.conname, format('- `%s`: `%s`', k.conname, regexp_replace(pg_get_constraintdef(k.oid), '\s+', ' ', 'g'))
    FROM tables t JOIN pg_constraint k ON k.conrelid = t.oid AND k.contype <> 'n'
    UNION ALL
    SELECT DISTINCT t.name, 5, 0, '', E'\nIndexes beyond those the constraints make:\n'
    FROM tables t JOIN pg_index i ON i.indrelid = t.oid WHERE NOT EXISTS (SELECT FROM pg_constraint k WHERE k.conindid = i.indexrelid AND k.conrelid = t.oid)
    UNION ALL
    SELECT t.name, 6, 0, c.relname, format('- `%s`: `%s`', c.relname, regexp_replace(pg_get_indexdef(i.indexrelid), '^CREATE (UNIQUE )?INDEX \S+ ON public\.', '\1'))
    FROM tables t JOIN pg_index i ON i.indrelid = t.oid JOIN pg_class c ON c.oid = i.indexrelid
    WHERE NOT EXISTS (SELECT FROM pg_constraint k WHERE k.conindid = i.indexrelid AND k.conrelid = t.oid)
    UNION ALL
    SELECT DISTINCT t.name, 7, 0, '', E'\nTriggers:\n' FROM tables t JOIN pg_trigger g ON g.tgrelid = t.oid AND NOT g.tgisinternal
    UNION ALL
    SELECT t.name, 8, 0, g.tgname, format('- `%s`: `%s`', g.tgname, regexp_replace(pg_get_triggerdef(g.oid), '^CREATE TRIGGER \S+ (.*) ON public\.\S+ ', '\1 '))
    FROM tables t JOIN pg_trigger g ON g.tgrelid = t.oid AND NOT g.tgisinternal
)
SELECT line FROM lines ORDER BY name COLLATE "C", part, ord, key COLLATE "C";
SELECT E'\n## Functions\n';
SELECT format('- `%s(%s)` returns `%s`', p.proname, pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid))
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
ORDER BY p.proname COLLATE "C";
