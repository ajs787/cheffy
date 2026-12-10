import type { ActivityItem } from './api';
import { firstUnreadReaction, reactionAskLine } from './reactionAsk';

const post = { id: 'p1', title: 'Iced Matcha', thumbPath: null, thumbUrl: null };
const item = (over: Partial<ActivityItem>): ActivityItem => ({
  id: 'n1',
  type: 'post_like',
  at: '2026-12-09T10:00:00Z',
  read: false,
  actor: null,
  anonymousName: null,
  post,
  commentId: null,
  commentBody: null,
  ...over,
});
const maya = { username: 'maya' } as ActivityItem['actor'];

describe('firstUnreadReaction', () => {
  it('picks the newest unread like, comment or rating; ignores follows, invites and read items', () => {
    const follow = item({ id: 'f', type: 'follow', post: null });
    const readLike = item({ id: 'r', read: true });
    const comment = item({ id: 'c', type: 'comment' });
    expect(firstUnreadReaction([follow, readLike, comment])?.id).toBe('c');
    expect(firstUnreadReaction([follow, readLike, item({ id: 'i', type: 'collab_invite' })])).toBeNull();
    expect(firstUnreadReaction([])).toBeNull();
  });
});

describe('reactionAskLine', () => {
  it('says who did what to which creation', () => {
    expect(reactionAskLine(item({ actor: maya }))).toBe('maya liked your “Iced Matcha”.');
    expect(reactionAskLine(item({ actor: maya, type: 'comment' }))).toBe('maya commented on your “Iced Matcha”.');
    expect(reactionAskLine(item({ actor: maya, type: 'comment_reply' }))).toBe('maya replied to you on “Iced Matcha”.');
    expect(reactionAskLine(item({ actor: maya, type: 'comment_like' }))).toBe(
      'maya liked your comment on “Iced Matcha”.',
    );
  });

  it('keeps anonymous people anonymous', () => {
    expect(reactionAskLine(item({}))).toBe('A chef liked your “Iced Matcha”.');
    expect(reactionAskLine(item({ type: 'community_rating' }))).toBe('A chef rated the look of your “Iced Matcha”.');
    expect(reactionAskLine(item({ type: 'comment', anonymousName: 'Chef #03' }))).toBe(
      'Chef #03 commented on your “Iced Matcha”.',
    );
  });

  it('shortens long titles', () => {
    const long = item({ actor: maya, post: { ...post, title: 'My Grandma’s Slow-Simmered Sunday Chicken Soup' } });
    expect(reactionAskLine(long)).toBe('maya liked your “My Grandma’s Slow-Simmered Sund…”.');
  });

  it('copes with a post that is no longer visible', () => {
    expect(reactionAskLine(item({ actor: maya, post: null }))).toBe('maya liked your creation.');
  });
});
