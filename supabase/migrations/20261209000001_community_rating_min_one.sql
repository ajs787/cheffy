-- Community ratings: show the average from the first rating (was three).
--
-- The owner's call: a creation with one look rating shows that score rather
-- than "1 rating · average from 3". Raters stay anonymous: no notification,
-- response or count ever names who rated (unchanged), so a single-rating
-- average shows a score but not whose it is.
--
-- Additive: replaces one constant function. community_rating_summary() reads
-- it at call time, so nothing else changes. 1.2.0 apps built before this
-- change still hide averages below three on their side; newer apps show
-- whatever average the server sends.

create or replace function public.community_rating_min_count()
returns integer
language sql
immutable
set search_path = ''
as $$ select 1 $$;
