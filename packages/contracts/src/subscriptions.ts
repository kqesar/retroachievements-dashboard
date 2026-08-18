import { z } from 'zod/mini';
import { raUsernameSchema, timestampSchema } from './common.ts';

export const subscriptionSchema = z.object({
  accountId: z.number(),
  username: z.string(),
  displayName: z.nullable(z.string()),
  avatarUrl: z.nullable(z.string()),
  isPrimary: z.boolean(),
  pausedAt: z.nullable(timestampSchema),
});
export type ISubscription = z.infer<typeof subscriptionSchema>;

export const subscriptionListSchema = z.array(subscriptionSchema);

export const addSubscriptionBodySchema = z.object({
  raUsername: raUsernameSchema,
});
export type IAddSubscriptionBody = z.infer<typeof addSubscriptionBodySchema>;

export const addSubscriptionResultSchema = z.object({
  accountId: z.number(),
  username: z.string(),
});
export type IAddSubscriptionResult = z.infer<typeof addSubscriptionResultSchema>;

export const healthSchema = z.object({
  status: z.string(),
  uptime: z.number(),
});
export type IHealth = z.infer<typeof healthSchema>;
