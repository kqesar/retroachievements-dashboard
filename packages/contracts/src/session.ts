import { z } from 'zod/mini';
import { raKeyStatusSchema, timestampSchema } from './common.ts';

/**
 * What the client stores as its signed-in user.
 *
 * `/auth/login` and `/auth/me` must both satisfy this exact shape. They did not:
 * login hand-built its payload and dropped `raKeyStatus`, so the onboarding
 * guard compared `undefined` to 'missing' and skipped its redirect without a
 * word. Deriving both handlers' return type from here is what makes that a
 * compile error rather than a silent behaviour change.
 */
export const sessionUserSchema = z.object({
  id: z.number(),
  login: z.string(),
  role: z.enum(['admin', 'user']),
  mustChangePassword: z.boolean(),
  raKeyStatus: raKeyStatusSchema,
});
export type ISessionUser = z.infer<typeof sessionUserSchema>;

export const activeSessionSchema = z.object({
  createdAt: timestampSchema,
  lastSeenAt: timestampSchema,
  expiresAt: timestampSchema,
  ip: z.nullable(z.string()),
  userAgent: z.nullable(z.string()),
  current: z.boolean(),
});
export type IActiveSession = z.infer<typeof activeSessionSchema>;

export const activeSessionListSchema = z.array(activeSessionSchema);

// --- request bodies ---------------------------------------------------------

export const loginBodySchema = z.object({
  login: z.string().check(z.minLength(1), z.maxLength(64)),
  password: z.string().check(z.minLength(1), z.maxLength(256)),
});
export type ILoginBody = z.infer<typeof loginBodySchema>;

export const changePasswordBodySchema = z.object({
  currentPassword: z.string().check(z.minLength(1), z.maxLength(256)),
  newPassword: z.string().check(z.minLength(1), z.maxLength(256)),
});
export type IChangePasswordBody = z.infer<typeof changePasswordBodySchema>;
