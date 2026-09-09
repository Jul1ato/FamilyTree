import { z } from "zod";
export const ExplanationSchema = z.object({
  operationId: z.string().uuid(),
  body: z.string().trim().max(4000).default(""),
  sourceUrl: z
    .union([
      z.literal(""),
      z
        .string()
        .url()
        .max(2000)
        .refine((v) => /^https?:\/\//.test(v)),
    ])
    .default(""),
});
export type Explanation = z.infer<typeof ExplanationSchema>;
export interface Summary {
  changeIds?: string[];
  sourceUrl?: string | null;
  changeId: string;
  discussionId: string;
  resolved: boolean;
  replyCount: number;
  explanation: string | null;
}
export interface Post {
  id: string;
  author_id: string | null;
  author_name: string | null;
  kind: "reply" | "explanation";
  body: string;
  source_url: string | null;
  mentions: string[];
  created_at: string;
  edited_at: string | null;
  removed_at: string | null;
}
export interface Discussion {
  id: string;
  userId: string;
  starterId: string | null;
  resolved: boolean;
  canModerate: boolean;
  canExplain: boolean;
  canResolve: boolean;
  muted: boolean;
  changes: {
    id: string;
    personId: string | null;
    personName: string | null;
    relatedPersonName: string | null;
    actorName: string | null;
    action: string;
    entityType: string;
    createdAt: string;
    recoveryState?: "trash" | "restored" | "gone" | null;
  }[];
  posts: Post[];
}
export interface Inbox {
  asOf: string;
  unread: number;
  items: {
    id: string;
    discussion_id: string;
    kind: string;
    actor_name?: string | null;
    person_name?: string | null;
    excerpt?: string | null;
    created_at: string;
    read_at: string | null;
    resolved: boolean;
  }[];
}
export interface Member {
  id: string;
  name: string;
}
