import type { ReviewComment, ReviewCommentRequest, ReviewCommentsResponse } from '../../../../../contracts/api.ts';
import { api } from '../../../shared/api.ts';
import { useResource } from '../../../shared/useResource.ts';

export interface Comments {
  all: ReviewComment[];
  textChars: number;
  error: string | null;
  add: (input: ReviewCommentRequest) => Promise<ReviewComment>;
  update: (id: string, patch: { text?: string; resolved?: boolean }) => Promise<void>;
  remove: (id: string) => Promise<void>;
  reload: () => Promise<void>;
}

// The project's comments, kept by the bridge in ERZA's data folder, so they survive a reload and a restart.
export function useComments(projectId: string): Comments {
  const base = `/api/projects/${projectId}/comments`;
  const { data, error, reload, replace } = useResource<ReviewCommentsResponse>(base);
  const all = data?.comments ?? [];
  const put = (comments: ReviewComment[]) => data && replace({ ...data, comments });
  return {
    all, error, reload, textChars: data?.textChars ?? 4000,
    add: async (input) => {
      const { comment } = await api<{ comment: ReviewComment }>(base, { method: 'POST', body: input });
      put([...all, comment]);
      return comment;
    },
    update: async (id, patch) => {
      const { comment } = await api<{ comment: ReviewComment }>(`${base}/${id}`, { method: 'PATCH', body: patch });
      put(all.map((c) => (c.id === id ? comment : c)));
    },
    remove: async (id) => {
      await api(`${base}/${id}`, { method: 'DELETE' });
      put(all.filter((c) => c.id !== id));
    },
  };
}
