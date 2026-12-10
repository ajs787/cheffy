import { REACTION_ASK_GAP_MS, usePushPromptStore } from './pushPrompt';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
  removeItem: jest.fn(() => Promise.resolve()),
}));

const initial = { offered: false, offeredAt: null, reactionOffered: false, visible: false, context: null };
const T0 = 1_000_000_000_000;

beforeAll(async () => {
  await usePushPromptStore.persist.rehydrate();
});
beforeEach(() => usePushPromptStore.setState(initial));
const state = () => usePushPromptStore.getState();

describe('push prompt', () => {
  it('the first offer happens once', () => {
    state().offerOnce(T0);
    expect(state()).toMatchObject({ offered: true, offeredAt: T0, visible: true, context: null });
    state().close();
    state().offerOnce(T0 + 1);
    expect(state().visible).toBe(false);
  });

  it('a reaction is a second, last chance, with what happened', () => {
    state().offerOnce(T0);
    state().close();
    state().offerOnReaction('maya liked your Iced Matcha.', T0 + REACTION_ASK_GAP_MS);
    expect(state()).toMatchObject({
      visible: true,
      reactionOffered: true,
      context: 'maya liked your Iced Matcha.',
    });
    state().close();
    state().offerOnReaction('sam liked your Ramen.', T0 + 2 * REACTION_ASK_GAP_MS);
    expect(state().visible).toBe(false);
  });

  it('waits a day after the first offer without using up the chance', () => {
    state().offerOnce(T0);
    state().close();
    state().offerOnReaction('maya liked your Iced Matcha.', T0 + REACTION_ASK_GAP_MS - 1);
    expect(state()).toMatchObject({ visible: false, reactionOffered: false });
    state().offerOnReaction('maya liked your Iced Matcha.', T0 + REACTION_ASK_GAP_MS);
    expect(state().visible).toBe(true);
  });

  it('can be the first ask, and then the generic one never comes', () => {
    state().offerOnReaction('A chef rated the look of your Ramen.', T0);
    expect(state()).toMatchObject({ visible: true, offered: true, offeredAt: T0 });
    state().close();
    state().offerOnce(T0 + 1);
    expect(state().visible).toBe(false);
  });

  it('never interrupts a sheet already open', () => {
    state().offerOnce(T0);
    state().offerOnReaction('maya liked your Iced Matcha.', T0 + REACTION_ASK_GAP_MS);
    expect(state()).toMatchObject({ reactionOffered: false, context: null });
  });

  it('waits for saved state before using the reaction ask', () => {
    const spy = jest.spyOn(usePushPromptStore.persist, 'hasHydrated').mockReturnValue(false);
    state().offerOnReaction('maya liked your Iced Matcha.', T0);
    expect(state()).toMatchObject({ visible: false, reactionOffered: false });
    spy.mockRestore();
  });

  it('opening from Settings shows the generic copy', () => {
    usePushPromptStore.setState({ context: 'old' });
    state().open();
    expect(state()).toMatchObject({ visible: true, context: null });
  });
});
