-- Rollback for 20261128000002_comment_request_id.sql.
--
-- Removes the request key. Comments are kept; only their keys are dropped.
-- An app that sends keys falls back to sending without them (it detects the
-- missing column), so roll back the app first only if that fallback is not
-- in the installed builds. Run only with the owner's approval:
--   npx supabase db query --linked --file supabase/rollback/20261128000002_comment_request_id.down.sql

begin;
drop trigger comments_0_request_once on public.comments;
drop function public.comments_request_once();
drop index public.comments_author_request_key;
alter table public.comments drop column client_request_id;
commit;
