/**
 * Role as a schema. Kept apart from `identity.ts` so that a module which only
 * needs to know "who may do this" does not drag in the whole KYC contract.
 */
import { z } from 'zod';
import { ROLES } from '@undal/shared-config';

export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;
