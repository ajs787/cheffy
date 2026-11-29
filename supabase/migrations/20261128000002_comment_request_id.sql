-- Comment idempotency: one comment per (author, request key).
--
-- The app picks a random request key for each draft and sends it with every
-- attempt. If an earlier attempt was saved but its response was lost, the
-- retry is refused with "comment already saved" (23505) and the app reads
-- back the saved comment by its key instead of posting it twice.
--
--   * Unique per author: the key means nothing across accounts, and RLS
--     (comments_insert_own: author_id = auth.uid()) stops anyone writing a
--     comment as someone else, key or not.
--   * Concurrent attempts: the unique index makes exactly one win; the other
--     fails with 23505 once the first commits.
--   * Checked first: other BEFORE INSERT triggers would otherwise refuse a
--     retry for a different reason ("attachment already used" for a picture,
--     the hourly rate limit). Triggers fire in name order, and
--     comments_0_request_once sorts before them.
--   * Existing comments keep a null key, which the index ignores. Anonymous
--     takes (posted through post_anonymous_take) don't use keys.
--
-- Rollback: supabase/rollback/20261128000002_comment_request_id.down.sql.

alter table public.comments add column client_request_id uuid;

create unique index comments_author_request_key
  on public.comments (author_id, client_request_id)
  where client_request_id is not null;

grant insert (client_request_id) on public.comments to authenticated;

create function public.comments_request_once()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.client_request_id is not null and new.author_id is not null and exists (
    select 1 from public.comments c
    where c.author_id = new.author_id and c.client_request_id = new.client_request_id
  ) then
    raise exception 'comment already saved'
      using errcode = '23505', constraint = 'comments_author_request_key';
  end if;
  return new;
end;
$$;

revoke all on function public.comments_request_once() from public, anon, authenticated;

create trigger comments_0_request_once
  before insert on public.comments
  for each row execute function public.comments_request_once();
