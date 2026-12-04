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

/** What the client sends to add an address. No uid: the token decides that. */
export const AddressInputSchema = LocationSetupSchema.extend({
  nickname: z.string().trim().max(40).default(''),
  isDefault: z.boolean().default(false),
});
export type AddressInput = z.infer<typeof AddressInputSchema>;

/**
 * Can Undal deliver to this point?
 *
 * `zoneName` is the polygon the point fell inside, so the app can say
 * "we deliver in Zindabazar" rather than a bare true. A customer outside every
 * zone gets `serviceable: false` — a normal answer, not an error.
 */
export const ServiceabilitySchema = z.object({
  serviceable: z.boolean(),
  zoneName: z.string().nullable(),
  lat: z.number(),
  lng: z.number(),
});
export type Serviceability = z.infer<typeof ServiceabilitySchema>;

/** The onboarding state derived from the account's data, not from its counter. */
export const OnboardingStateSchema = z.object({
  step: OnboardingStepSchema,
  complete: z.boolean(),
  nextStep: OnboardingStepSchema.nullable(),
  missing: z.array(z.string()),
});
export type OnboardingState = z.infer<typeof OnboardingStateSchema>;

/** Profile as the API returns it, including what onboarding still needs. */
export const ProfileViewSchema = ProfileSchema.extend({
  email: z.string(),
  phoneVerified: z.boolean(),
  onboarding: OnboardingStateSchema,
  addressCount: z.number().int().min(0),
  locationSource: z.enum(['search', 'gps', 'pin']).nullable(),
});
export type ProfileView = z.infer<typeof ProfileViewSchema>;

/** A sign-in method, for the account screen and for support. */
export const SignInMethodSchema = z.object({
  provider: z.enum(['password', 'google', 'github', 'yahoo']),
  identifier: z.string(),
  firstSeenAt: TimestampSchema,
  lastSeenAt: TimestampSchema,
});
export type SignInMethod = z.infer<typeof SignInMethodSchema>;

/** Self-service profile edit. The role is deliberately absent. */
export const ProfileUpdateSchema = z
  .object({
    displayName: z.string().trim().min(2).max(80).optional(),
    phone: PhoneSchema.optional(),
    avatarUrl: z.string().url().max(2048).or(z.literal('')).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'send at least one field to change',
  });
export type ProfileUpdate = z.infer<typeof ProfileUpdateSchema>;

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
