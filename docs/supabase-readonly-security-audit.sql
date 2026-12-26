-- Florería Florentina: read-only Supabase security review.
-- Run in the Supabase SQL editor as an authorized administrator.
-- Every statement is SELECT-only. This file changes no policies or records.
-- Results may be sensitive: do not paste raw SQL result rows into public issues.

-- 1. Are application tables using row-level security?
SELECT n.nspname AS schema_name,
       c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r','p')
  AND c.relname IN ('products','product_images')
ORDER BY c.relname;

-- 2. What exact policies exist? Review their conditions and roles.
SELECT schemaname, tablename, policyname,
       permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('products','product_images')
ORDER BY tablename, policyname;

-- 3. Which privileges are granted to anonymous/authenticated roles?
SELECT table_schema, table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('products','product_images')
  AND grantee IN ('anon','authenticated','PUBLIC')
ORDER BY table_name, grantee, privilege_type;

-- 4. Is the product-image bucket intentionally public?
SELECT id, name, public, file_size_limit, allowed_mime_types
FROM storage.buckets
WHERE id = 'product-images';

-- 5. What storage object policies exist? Do not change without understanding
-- all existing uploads and authorized access workflows.
SELECT schemaname, tablename, policyname,
       permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
ORDER BY policyname;
