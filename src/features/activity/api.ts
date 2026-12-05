import { mapUserListItem, USER_LIST_SELECT, type UserListRow } from '@/features/social/api';
import { unwrap } from '@/lib/errors';
import { supabase } from '@/lib/supabase/client';
import { fetchRows } from '@/lib/supabase/query';
import { anonymousName } from '@/features/comments/anonymous';
import { commentPreviewText } from '@/features/comments/preview';
import { signPostImagePaths } from '@/lib/supabase/storage';
import type { UserListItem } from '@/types/models';

export type NotificationType =
  | 'follow'
  | 'follow_request'
  | 'follow_accepted'
  | 'post_like'
  | 'comment'
  | 'comment_reply'
  | 'comment_like'
  | 'collab_invite'
  | 'collab_accepted'
  | 'comment_mention'
  | 'community_rating';

export interface ActivityPost {
  id: string;
  title: string;
  thumbPath: string | null;
  thumbUrl: string | null;
}

export interface ActivityItem {
  id: string;
  type: NotificationType;
  at: string;
  read: boolean;
  /** Null for an anonymous take: see `anonymousName`. */
  actor: UserListItem | null;
  /** "Chef #01" when an anonymous take is what happened (no actor is ever sent). */
  anonymousName: string | null;
  /** Null for follow events, or when the post is no longer visible. */
  post: ActivityPost | null;
  commentId: string | null;
  commentBody: string | null;
}

interface NotificationRow {
  id: string;
  type: NotificationType;
  created_at: string;
  read_at: string | null;
  comment_id: string | null;
  actor_id: string | null;
  actor: UserListRow | null;
  post: { id: string; title: string; images: { thumb_path: string; position: number }[] } | null;
  comment: { body: string; media_kind?: 'photo' | 'sticker' | null; anon_number?: number | null } | null;
}

const NOTIFICATION_SELECT = `
  id, type, created_at, read_at, comment_id, actor_id,
  actor:profiles!notifications_actor_id_fkey(${USER_LIST_SELECT}),
  post:posts(id, title, images:post_images(thumb_path, position)),
  comment:comments(body, media_kind, anon_number)
`;

export const ACTIVITY_LIMIT = 100;

const POST_TYPES: readonly NotificationType[] = [
  'post_like',
  'comment',
  'comment_reply',
  'comment_like',
  'collab_invite',
  'collab_accepted',
  'comment_mention',
  'community_rating',
];

/** Who did it, as shown: a username, or a Chef name for an anonymous take. */
export function actorName(item: Pick<ActivityItem, 'actor' | 'anonymousName'>): string {
  return item.actor?.username ?? item.anonymousName ?? 'Someone';
}

const LIKE_TYPES: readonly NotificationType[] = ['post_like', 'comment_like'];

/**
 * Who an actor-less notification is from. Only an anonymous action has no
 * actor_id; a set actor_id whose profile didn't come back is someone hidden by
 * a block (or gone), so that row is dropped (null). An anonymous like is
 * "A chef": its comment is the liked one, whose Chef number isn't the liker's.
 */
function anonymousActorName(row: NotificationRow): string | null {
  if (row.actor_id !== null) return null;
  // Grouped per post and never names raters: one or many, it's "The community".
  if (row.type === 'community_rating') return 'The community';
  if (LIKE_TYPES.includes(row.type)) return 'A chef';
  const n = row.comment?.anon_number;
  return n == null ? null : anonymousName(n);
}

/**
 * Maps a row; drops ones whose actor or post the viewer can no longer see.
 * An anonymous take's notification has no actor, only its comment's Chef number.
 */
export function mapNotification(row: NotificationRow): ActivityItem | null {
  const anonName = row.actor ? null : anonymousActorName(row);
  if (!row.actor && anonName === null) return null;
  if (POST_TYPES.includes(row.type) && !row.post) return null;
  const cover = row.post ? [...row.post.images].sort((a, b) => a.position - b.position)[0] : undefined;
  return {
    id: row.id,
    type: row.type,
    at: row.created_at,
    read: row.read_at !== null,
    actor: row.actor ? mapUserListItem(row.actor) : null,
    anonymousName: anonName,
    post: row.post
      ? { id: row.post.id, title: row.post.title, thumbPath: cover?.thumb_path ?? null, thumbUrl: null }
      : null,
    commentId: row.comment_id,
    commentBody: row.comment ? commentPreviewText(row.comment.body, row.comment.media_kind) || null : null,
  };
}

export async function fetchActivity(): Promise<ActivityItem[]> {
  const rows = await fetchRows<NotificationRow>(
    supabase
      .from('notifications')
      .select(NOTIFICATION_SELECT)
      .order('created_at', { ascending: false })
      .limit(ACTIVITY_LIMIT),
  );
  const items = rows.map(mapNotification).filter((i): i is ActivityItem => i !== null);
  const paths = items.flatMap((i) => (i.post?.thumbPath ? [i.post.thumbPath] : []));
  const urls = paths.length ? await signPostImagePaths(paths) : {};
  return items.map((i) =>
    i.post?.thumbPath ? { ...i, post: { ...i.post, thumbUrl: urls[i.post.thumbPath] ?? null } } : i,
  );
}

/** One notification by id (for the in-app banner). */
export async function fetchNotification(id: string): Promise<ActivityItem | null> {
  const rows = await fetchRows<NotificationRow>(
    supabase.from('notifications').select(NOTIFICATION_SELECT).eq('id', id).limit(1),
  );
  return rows[0] ? mapNotification(rows[0]) : null;
}

export async function fetchUnreadCount(): Promise<number> {
  return Number(unwrap(await supabase.rpc('unread_notification_count')) ?? 0);
}

export async function markAllRead(): Promise<void> {
  unwrap(await supabase.rpc('mark_notifications_read'));
}

/** "liked your Iced Matcha" — what follows the actor's username. */
export function describe(item: Pick<ActivityItem, 'type' | 'post' | 'commentBody'>): string {
  const title = item.post?.title ?? 'your post';
  switch (item.type) {
    case 'follow':
      return 'started following you';
    case 'follow_request':
      return 'asked to follow you';
    case 'follow_accepted':
      return 'accepted your follow request';
    case 'post_like':
      return `liked your ${title}`;
    case 'comment':
      return `commented on ${title}`;
    case 'comment_reply':
      return `replied to you on ${title}`;
    case 'comment_like':
      return `liked your comment on ${title}`;
    case 'collab_invite':
      return `invited you to co-post ${item.post?.title ?? 'a creation'}`;
    case 'collab_accepted':
      return `is now a co-creator of ${title}`;
    case 'comment_mention':
      return `mentioned you in a comment on ${item.post?.title ?? 'a post'}`;
    case 'community_rating':
      // Anonymous and grouped per post; the score is never sent.
      return `rated the look of your ${item.post?.title ?? 'creation'}`;
  }
}

/** Where tapping a notification goes. */
export type ActivityTarget =
  | { pathname: '/activity' }
  | { pathname: '/user/[id]'; params: { id: string } }
  | { pathname: '/post/[id]'; params: { id: string; focus?: string; comment?: string } };

const COMMENT_TYPES: readonly NotificationType[] = [
  'comment',
  'comment_reply',
  'comment_like',
  'comment_mention',
];

export function activityTarget(
  item: Pick<ActivityItem, 'type' | 'post' | 'actor'> & { commentId?: string | null },
): ActivityTarget {
  if (!item.post) {
    // Anonymous notifications always have a post; without one there's nowhere better than Activity.
    return item.actor ? { pathname: '/user/[id]', params: { id: item.actor.id } } : { pathname: '/activity' };
  }
  if (!COMMENT_TYPES.includes(item.type)) return { pathname: '/post/[id]', params: { id: item.post.id } };
  // Opens the post scrolled to that comment (its thread opened for a reply).
  return {
    pathname: '/post/[id]',
    params: item.commentId
      ? { id: item.post.id, focus: 'comments', comment: item.commentId }
      : { id: item.post.id, focus: 'comments' },
  };
}
