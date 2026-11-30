import { z } from 'zod/mini';

/**
 * Machine-readable reasons a request was refused.
 *
 * Most refusals carry only a human `message`, and clients branch on the HTTP
 * status. A code exists where the status alone is ambiguous: a 403 from the
 * change-password route already means "wrong current password", so the
 * forced-change refusal needs a name the client can recognise on any route.
 */
export const apiErrorCodeSchema = z.enum(['password_change_required']);
export type TApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorSchema = z.object({
  message: z.string(),
  code: z.optional(apiErrorCodeSchema),
});
export type IApiError = z.infer<typeof apiErrorSchema>;
