import { z } from 'zod/mini';
import { raKeyStatusSchema, raUsernameSchema, timestampSchema } from './common.ts';

/**
 * The API key itself is never part of any response: it is encrypted at rest and
 * only ever leaves the server as a mask. That asymmetry is deliberate, so the
 * request and response schemas here are not two views of one object.
 */
export const credentialsStatusSchema = z.object({
  raUsername: z.nullable(z.string()),
  maskedKey: z.nullable(z.string()),
  status: raKeyStatusSchema,
  checkedAt: z.nullable(timestampSchema),
});
export type ICredentialsStatus = z.infer<typeof credentialsStatusSchema>;

export const setCredentialsBodySchema = z.object({
  raUsername: raUsernameSchema,
  apiKey: z.string().check(z.minLength(8), z.maxLength(128)),
});
export type ISetCredentialsBody = z.infer<typeof setCredentialsBodySchema>;
