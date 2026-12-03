import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuthStore, useUserId } from '@/features/auth/store';
import { queryKeys } from '@/lib/query/keys';
import type { Profile } from '@/types/models';

import {
  createProfile,
  deleteAccount,
  fetchMyProfile,
  fetchProfile,
  fetchProfileStats,
  setAccountPrivacy,
  setDiscoverable,
  setMostHatedOptIn,
  updateProfile,
  type ProfileInput,
} from './api';

export function useMyProfile() {
  const userId = useUserId();
  return useQuery({
    queryKey: queryKeys.profile(userId ?? 'anonymous'),
    queryFn: () => fetchMyProfile(userId!),
    enabled: !!userId,
    staleTime: 5 * 60_000,
  });
}

export function useProfile(userId: string | undefined) {
  return useQuery({
    queryKey: [...queryKeys.profile(userId ?? ''), 'viewer'],
    queryFn: () => fetchProfile(userId!),
    enabled: !!userId,
  });
}

export function useProfileStats(userId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.profileStats(userId ?? ''),
    queryFn: () => fetchProfileStats(userId!),
    enabled: !!userId,
  });
}

export function useCreateProfile() {
  const qc = useQueryClient();
  const userId = useUserId();
  return useMutation({
    mutationFn: (input: ProfileInput) => createProfile(userId!, input),
    onSuccess: (profile) => qc.setQueryData(queryKeys.profile(profile.id), profile),
  });
}

export function useUpdateProfile() {
  const qc = useQueryClient();
  const userId = useUserId();
  const { data: current } = useMyProfile();
  return useMutation({
    mutationFn: (input: ProfileInput) => {
      if (!userId || !current) throw new Error('Profile not loaded');
      return updateProfile(userId, current, input);
    },
    onSuccess: (profile) => {
      const embedded =
        !current ||
        current.avatarPath !== profile.avatarPath ||
        current.displayName !== profile.displayName ||
        current.username !== profile.username;
      qc.setQueryData(queryKeys.profile(profile.id), profile);
      // Names and avatars are embedded in posts, comments, activity and
      // people lists, and a replaced photo file is deleted: refetch them.
      if (embedded) {
        for (const prefix of [queryKeys.posts, ['comments'], ['activity'], ['users'], ['connections'], ['rankings']]) {
          void qc.invalidateQueries({ queryKey: prefix });
        }
      }
      void qc.invalidateQueries({ queryKey: [...queryKeys.profile(profile.id), 'viewer'] });
    },
  });
}

/** Public ↔ private. Optimistic; going public also approves pending requests (server-side). */
export function useSetAccountPrivacy() {
  const qc = useQueryClient();
  const userId = useUserId();
  return useMutation({
    mutationFn: (isPrivate: boolean) => {
      if (!userId) throw new Error('Not signed in');
      return setAccountPrivacy(userId, isPrivate);
    },
    onMutate: async (isPrivate) => {
      const key = queryKeys.profile(userId ?? 'anonymous');
      await qc.cancelQueries({ queryKey: key, exact: true });
      const previous = qc.getQueryData<Profile | null>(key);
      if (previous) qc.setQueryData(key, { ...previous, isPrivate });
      return { previous, key };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) qc.setQueryData(context.key, context.previous);
    },
    onSuccess: (profile) => {
      qc.setQueryData(queryKeys.profile(profile.id), profile);
      void qc.invalidateQueries({ queryKey: [...queryKeys.profile(profile.id), 'viewer'] });
      void qc.invalidateQueries({ queryKey: queryKeys.followRequests });
      void qc.invalidateQueries({ queryKey: queryKeys.profileStats(profile.id) });
    },
  });
}

/** Suggest-my-account opt-in/out. Optimistic. */
export function useSetDiscoverable() {
  const qc = useQueryClient();
  const userId = useUserId();
  return useMutation({
    mutationFn: (discoverable: boolean) => {
      if (!userId) throw new Error('Not signed in');
      return setDiscoverable(userId, discoverable);
    },
    onMutate: async (discoverable) => {
      const key = queryKeys.profile(userId ?? 'anonymous');
      await qc.cancelQueries({ queryKey: key, exact: true });
      const previous = qc.getQueryData<Profile | null>(key);
      if (previous) qc.setQueryData(key, { ...previous, discoverable });
      return { previous, key };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) qc.setQueryData(context.key, context.previous);
    },
    onSuccess: (profile) => qc.setQueryData(queryKeys.profile(profile.id), profile),
  });
}

/** Most Hated opt-in/out. Optimistic. */
export function useSetMostHatedOptIn() {
  const qc = useQueryClient();
  const userId = useUserId();
  return useMutation({
    mutationFn: (allow: boolean) => {
      if (!userId) throw new Error('Not signed in');
      return setMostHatedOptIn(userId, allow);
    },
    onMutate: async (allow) => {
      const key = queryKeys.profile(userId ?? 'anonymous');
      await qc.cancelQueries({ queryKey: key, exact: true });
      const previous = qc.getQueryData<Profile | null>(key);
      if (previous) qc.setQueryData(key, { ...previous, allowMostHated: allow });
      return { previous, key };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) qc.setQueryData(context.key, context.previous);
    },
    onSuccess: (profile) => {
      qc.setQueryData(queryKeys.profile(profile.id), profile);
      void qc.invalidateQueries({ queryKey: queryKeys.mostHated });
    },
  });
}

export function useDeleteAccount() {
  return useMutation({
    mutationFn: async () => {
      if (!useAuthStore.getState().session) throw new Error('Not signed in');
      await deleteAccount();
    },
  });
}
