import type { ActivityItem, NotificationType } from './api';

const VERBS: Partial<Record<NotificationType, string>> = {
  post_like: 'liked',
  comment: 'commented on',
  comment_reply: 'replied to you on',
  comment_like: 'liked your comment on',
  comment_mention: 'mentioned you on',
  community_rating: 'rated the look of',
};

/** The newest unread reaction to something of yours (likes, comments, ratings). */
export function firstUnreadReaction(items: readonly ActivityItem[]): ActivityItem | null {
  return items.find((item) => !item.read && VERBS[item.type] !== undefined) ?? null;
}

const TITLE_MAX = 32;

/** “Title”, shortened so the sheet's centred line stays a few lines long. */
function quoted(title: string): string {
  const t = title.trim();
  return `“${t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t}”`;
}

/** "maya liked your “Iced Matcha”." Anonymous actors stay anonymous ("A chef", "Chef #03"). */
export function reactionAskLine(item: ActivityItem): string {
  const who = item.actor?.username ?? item.anonymousName ?? 'A chef';
  const verb = VERBS[item.type] ?? 'reacted to';
  const onComment = item.type === 'comment_like' || item.type === 'comment_reply' || item.type === 'comment_mention';
  const what = item.post
    ? `${onComment ? '' : 'your '}${quoted(item.post.title)}`
    : onComment
      ? 'a post'
      : 'your creation';
  return `${who} ${verb} ${what}.`;
}
