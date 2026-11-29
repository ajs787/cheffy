/** Queries shared by the Discover perf script and the equivalence test. */
const PROFILE = 'id, username, display_name, avatar_path';

/** What PostgREST runs for `.rpc(fn).select(POST_SELECT)`: each embed is a
 * subquery on its own table, under that table's RLS. */
export const postgrestShape = (from: string) => `
  select p.id, p.title, p.rating, p.like_count, p.comment_count, p.published_at,
    (select row_to_json(a) from (select ${PROFILE} from public.profiles where id = p.author_id) a) as author,
    (select row_to_json(c) from (select id, slug, name from public.categories where id = p.primary_category_id) c) as "primary",
    (select row_to_json(c) from (select id, slug, name from public.categories where id = p.meal_type_id) c) as meal_type,
    (select coalesce(json_agg(x), '[]') from (
       select pc.position, (select row_to_json(c) from (select id, slug, name, kind from public.categories where id = pc.category_id) c) as category
       from public.post_categories pc where pc.post_id = p.id) x) as classifications,
    (select coalesce(json_agg(x), '[]') from (
       select id, storage_path, thumb_path, width, height, position from public.post_images where post_id = p.id) x) as images,
    (select coalesce(json_agg(x), '[]') from (
       select (select row_to_json(t) from (select id, slug, name from public.tags where id = pt.tag_id) t) as tag
       from public.post_tags pt where pt.post_id = p.id) x) as post_tags,
    public.viewer_has_liked(p) as viewer_has_liked,
    public.viewer_liked_anonymously(p) as viewer_liked_anonymously,
    public.viewer_has_saved(p) as viewer_has_saved,
    (select coalesce(json_agg(x), '[]') from (
       select c.status, (select row_to_json(u) from (select ${PROFILE} from public.profiles where id = c.user_id) u) as "user"
       from public.post_collaborators c where c.post_id = p.id) x) as collaborators,
    (select coalesce(json_agg(x), '[]') from (
       select user_id, rating, review from public.post_evaluations where post_id = p.id) x) as evaluations
  from ${from} p`;

export const DISCOVER_CASES: { name: string; args: string }[] = [
  { name: 'top 30d', args: `p_sort => 'top', p_since => now() - interval '30 days', p_limit => 10` },
  { name: 'loved 14d', args: `p_sort => 'loved', p_since => now() - interval '14 days', p_limit => 10` },
  { name: 'recent friends', args: `p_sort => 'recent', p_following_only => true, p_limit => 10` },
  {
    name: 'budget 60d',
    args: `p_sort => 'top', p_budget => true, p_since => now() - interval '60 days', p_limit => 10`,
  },
  { name: 'just posted', args: `p_sort => 'recent', p_limit => 18` },
];
