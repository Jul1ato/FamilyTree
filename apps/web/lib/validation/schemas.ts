import { z } from "zod";

export const ROLE_ENUM = z.enum(["viewer", "editor", "admin"]);
export type ValidRole = z.infer<typeof ROLE_ENUM>;

export const PersonEditsSchema = z.object({
  name:          z.string().max(200),
  firstName:     z.string().max(100),
  middleName:    z.string().max(100),
  surname:       z.string().max(100),
  nickname:      z.string().max(100),
  gender:        z.enum(["M", "V", "X"]),
  birthDateRaw:  z.string().max(50),
  deathDateRaw:  z.string().max(50),
  alive:         z.boolean().nullable(),
  notes:         z.string().max(10_000),
  isPlaceholder: z.boolean(),
  // Optional because editors don't send it. Server-side we additionally
  // gate the write on can_manage_privacy (owner/admin only).
  hidden:        z.boolean().optional(),
});

export const CreatePersonSchema = z.object({
  name:   z.string().min(1).max(200),
  gender: z.enum(["M", "V", "X"]),
});

export const CreateInviteSchema = z.object({
  treeId: z.string().uuid(),
  role:   ROLE_ENUM,
});

export const ChangeMemberRoleSchema = z.object({
  treeId:  z.string().uuid(),
  userId:  z.string().uuid(),
  newRole: ROLE_ENUM,
});

export const TreeImportSchema = z.object({
  name: z.string().min(1).max(200),
});

export const RequestAccessSchema = z.object({
  treeId: z.string().uuid(),
});
