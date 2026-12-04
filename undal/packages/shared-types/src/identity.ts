/**
 * Identity, onboarding and KYC contracts.
 *
 * There is no OTP anywhere in this file and there never will be: the brief
 * forbids paid SMS/email, so phone accounts use a password like everything else.
 * KYC documents are referenced by URL — the bytes went to Cloudinary through a
 * Pages Function, and the Worker only ever sees where they landed.
 */
import { z } from 'zod';
import { PhoneSchema, TimestampSchema, UidSchema, UuidSchema } from './primitives.js';
import { RoleSchema } from './role.js';

export const OnboardingStepSchema = z.enum([
  'welcome',
  'account',
  'location',
  'profile',
  'kyc',
  'done',
]);
export type OnboardingStep = z.infer<typeof OnboardingStepSchema>;

export const ProfileSchema = z.object({
  uid: UidSchema,
  role: RoleSchema,
  displayName: z.string().max(80),
  phone: z.string().max(20),
  avatarUrl: z.string().url().or(z.literal('')),
  onboardingStep: OnboardingStepSchema,
  onboardingComplete: z.boolean(),
  createdAt: TimestampSchema,
});
export type Profile = z.infer<typeof ProfileSchema>;

/** The customer's location setup: search, GPS, or a dropped pin. */
export const LocationSetupSchema = z
  .object({
    source: z.enum(['search', 'gps', 'pin']),
    address: z.string().trim().min(3).max(300),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    label: z.enum(['home', 'work', 'other']).default('home'),
  })
  .describe('one saved address');
export type LocationSetup = z.infer<typeof LocationSetupSchema>;

export const AddressSchema = LocationSetupSchema.extend({
  id: UuidSchema,
  isDefault: z.boolean(),
});
export type Address = z.infer<typeof AddressSchema>;

export const KycKindSchema = z.enum([
  'vendor_restaurant',
  'vendor_home_kitchen',
  'rider_motorbike',
  'rider_bicycle',
]);
export type KycKind = z.infer<typeof KycKindSchema>;

export const KycStatusSchema = z.enum(['pending', 'approved', 'rejected']);
export type KycStatus = z.infer<typeof KycStatusSchema>;

export const PayoutMethodSchema = z.enum(['bkash', 'nagad', 'bank']);
export type PayoutMethod = z.infer<typeof PayoutMethodSchema>;

/** A payout account. `accountRef` is write-only at the API: reads are masked. */
export const PayoutAccountSchema = z.object({
  id: UuidSchema,
  method: PayoutMethodSchema,
  accountName: z.string().min(2).max(100),
  /** Masked on read: `01XXXXX6789`. */
  accountRefMasked: z.string(),
  bankName: z.string().max(100).default(''),
  branch: z.string().max(100).default(''),
});
export type PayoutAccount = z.infer<typeof PayoutAccountSchema>;

export const PayoutAccountInputSchema = z
  .object({
    method: PayoutMethodSchema,
    accountName: z.string().trim().min(2).max(100),
    accountRef: z.string().trim().min(4).max(40),
    bankName: z.string().trim().max(100).default(''),
    branch: z.string().trim().max(100).default(''),
  })
  .refine((value) => value.method !== 'bank' || (value.bankName.length > 0 && value.branch.length > 0), {
    message: 'a bank account needs the bank name and the branch',
    path: ['bankName'],
  });
export type PayoutAccountInput = z.infer<typeof PayoutAccountInputSchema>;

/**
 * A KYC submission. The required documents differ per kind, and the refinement
 * mirrors the brief exactly: a motorbike rider needs a licence, an RC and a tax
 * token; a bicycle rider needs a bicycle and nothing more.
 */
export const KycSubmissionInputSchema = z
  .object({
    kind: KycKindSchema,
    fullName: z.string().trim().min(2).max(100),
    phone: PhoneSchema,
    /** NID, passport, or birth certificate — always at least one. */
    identityDocUrl: z.string().url('upload the identity document'),
    tradeLicenseUrl: z.string().url().optional(),
    tinUrl: z.string().url().optional(),
    binUrl: z.string().url().optional(),
    utilityBillUrl: z.string().url().optional(),
    drivingLicenseUrl: z.string().url().optional(),
    vehicleRegistrationUrl: z.string().url().optional(),
    taxTokenUrl: z.string().url().optional(),
    bicyclePhotoUrl: z.string().url().optional(),
    payoutAccount: PayoutAccountInputSchema,
  })
  .superRefine((value, ctx) => {
    const require = (key: keyof typeof value, message: string): void => {
      if (!value[key]) ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [key] });
    };
    switch (value.kind) {
      case 'vendor_restaurant':
        require('tradeLicenseUrl', 'a restaurant needs its trade licence');
        require('tinUrl', 'a restaurant needs its TIN certificate');
        require('binUrl', 'a restaurant needs its BIN certificate');
        break;
      case 'vendor_home_kitchen':
        require('utilityBillUrl', 'a home kitchen needs a recent utility bill');
        break;
      case 'rider_motorbike':
        require('drivingLicenseUrl', 'a motorbike rider needs a driving licence');
        require('vehicleRegistrationUrl', 'a motorbike rider needs the vehicle registration');
        require('taxTokenUrl', 'a motorbike rider needs the tax token');
        break;
      case 'rider_bicycle':
        require('bicyclePhotoUrl', 'a bicycle rider needs a photo of the bicycle');
        break;
    }
  });
export type KycSubmissionInput = z.infer<typeof KycSubmissionInputSchema>;

export const KycSubmissionSchema = z.object({
  id: UuidSchema,
  uid: UidSchema,
  kind: KycKindSchema,
  status: KycStatusSchema,
  /** Present only when rejected, and always shown to the person who submitted. */
  reason: z.string().max(500).default(''),
  submittedAt: TimestampSchema,
});
export type KycSubmission = z.infer<typeof KycSubmissionSchema>;
