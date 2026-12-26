-- Florería Florentina — public table privileges, applied to the connected
-- Supabase project "floreria-florentina-dev" on December 26, 2026.
-- Original Supabase migration name:
-- restrict_florentina_public_table_privileges
-- Version: 20261226163237
--
-- This is an audited reference copy for code review; this exact change has
-- already been applied to the CONNECTED DEVELOPMENT PROJECT, not independently
-- confirmed against any separate production Supabase project.
--
-- Existing RLS policies allow anon/authenticated to SELECT only visible
-- products and the associated product_images rows. The inquiries table has
-- RLS enabled and intentionally no public policies.
--
-- The previous grants permitted anon/authenticated to use TRUNCATE, which is
-- NOT governed by row-level security. Remove those needless privileges.

BEGIN;

REVOKE ALL PRIVILEGES ON TABLE
  public.products, public.product_images, public.inquiries
FROM anon, authenticated;

GRANT SELECT ON TABLE
  public.products, public.product_images
TO anon, authenticated;

COMMIT;

-- Verify:
-- SELECT has_table_privilege('anon','public.products','TRUNCATE');
-- Expected false.
-- SELECT has_table_privilege('anon','public.products','SELECT');
-- Expected true, still constrained by RLS.
-- SELECT has_table_privilege('authenticated','public.inquiries','SELECT');
-- Expected false.
-- SELECT has_table_privilege('service_role','public.products','INSERT');
-- Expected true.
