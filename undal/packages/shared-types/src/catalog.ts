/**
 * Catalog contracts: categories, stores, menus.
 *
 * The read shapes are what the Home screen renders; the write shapes are what
 * a vendor submits. They are deliberately different objects — a store card
 * carries a ranking score and a distance that a vendor must never be able to
 * set, while a store draft carries documents and hours that a card never shows.
 */
import { z } from 'zod';
import {
  CoordinateSchema,
  PoishaSchema,
  ScheduleSchema,
  TimestampSchema,
  UuidSchema,
} from './primitives.js';

export const StoreTypeSchema = z.enum(['restaurant', 'home_kitchen', 'cloud_kitchen']);
export type StoreType = z.infer<typeof StoreTypeSchema>;

export const StoreStatusSchema = z.enum(['pending', 'approved', 'suspended', 'closed']);
export type StoreStatus = z.infer<typeof StoreStatusSchema>;

/* ------------------------------- categories ------------------------------- */

export const CategorySchema = z.object({
  id: UuidSchema,
  parentId: UuidSchema.nullable(),
  slug: z.string(),
  nameBn: z.string(),
  nameEn: z.string(),
  sort: z.number().int(),
  itemCount: z.number().int().min(0).default(0),
});
export type Category = z.infer<typeof CategorySchema>;

/**
 * What an admin submits to create or rename a category.
 *
 * `slug` is lower-case ASCII with single hyphens because it is an identifier,
 * not a label: it goes in URLs, analytics events and (eventually) sitemaps. The
 * two names are the labels, and both are required — a category that exists in
 * only one language renders as a blank rail for half the customers.
 */
export const CategorySlugSchema = z
  .string()
  .trim()
  .min(2, 'a slug needs at least two characters')
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'use lower-case letters, digits and single hyphens');

export const CategoryInputSchema = z.object({
  slug: CategorySlugSchema,
  nameBn: z.string().trim().min(1).max(80),
  nameEn: z.string().trim().min(1).max(80),
  parentId: UuidSchema.nullable().optional(),
  sort: z.number().int().min(0).max(10_000).default(0),
});
export type CategoryInput = z.infer<typeof CategoryInputSchema>;

/* --------------------------------- stores --------------------------------- */

/** What a customer sees in a list. */
export const StoreCardSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  type: StoreTypeSchema,
  logoUrl: z.string().url().or(z.literal('')),
  coverUrl: z.string().url().or(z.literal('')),
  rating: z.number().min(0).max(5),
  ratingCount: z.number().int().min(0),
  distanceKm: z.number().min(0),
  /** Minutes; the store's own smart default, not a promise about this order. */
  prepMinutes: z.number().int().min(0),
  deliveryFeePoisha: PoishaSchema,
  minOrderPoisha: PoishaSchema,
  isOpenNow: z.boolean(),
  /**
   * Minutes until the store opens, when it is closed but will open within the
   * day. `null` when it is open now, or closed for the rest of the week — a card
   * showing "opens in 3 days" is worse than one showing "closed".
   */
  opensInMinutes: z.number().int().min(0).nullable().default(null),
  /** Ranking score from `@undal/shared-math`. Never a paid placement. */
  rankScore: z.number().min(0).max(100),
});
export type StoreCard = z.infer<typeof StoreCardSchema>;

/** What a customer sees on the store page. */
export const StoreDetailSchema = StoreCardSchema.extend({
  description: z.string(),
  phone: z.string(),
  address: z.string(),
  coordinate: CoordinateSchema,
  schedule: ScheduleSchema,
  categoryIds: z.array(UuidSchema),
  /** True when the store is configured for on-demand orders only. */
  onDemandOnly: z.boolean(),
  prepBaseMinutes: z.number().int().min(0).max(200),
});
export type StoreDetail = z.infer<typeof StoreDetailSchema>;

/* ---------------------------------- menu ---------------------------------- */

export const MenuItemSchema = z.object({
  id: UuidSchema,
  storeId: UuidSchema,
  name: z.string(),
  description: z.string(),
  pricePoisha: PoishaSchema,
  imageUrl: z.string().url().or(z.literal('')),
  available: z.boolean(),
  categoryIds: z.array(UuidSchema),
  updatedAt: TimestampSchema,
});
export type MenuItem = z.infer<typeof MenuItemSchema>;

export const MenuItemDraftSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).default(''),
  pricePoisha: PoishaSchema.refine((value) => value > 0, 'an item needs a price'),
  imageUrl: z.string().url().or(z.literal('')).default(''),
  available: z.boolean().default(true),
  categoryIds: z.array(UuidSchema).max(3).default([]),
});
export type MenuItemDraft = z.infer<typeof MenuItemDraftSchema>;

/* ------------------------------ store pages ------------------------------- */

/**
 * One store page: the detail, plus the menu grouped by the categories its items
 * carry.
 *
 * The menu is part of the page rather than a second request because a store page
 * without its menu is a store page a customer bounces from, and the whole menu
 * of one kitchen is a single indexed read.
 */
export const MenuSectionSchema = z.object({
  /** The category, or `null` for items that belong to none. */
  category: CategorySchema.nullable(),
  items: z.array(MenuItemSchema),
});
export type MenuSection = z.infer<typeof MenuSectionSchema>;

export const StorePageSchema = z.object({
  store: StoreDetailSchema,
  sections: z.array(MenuSectionSchema),
  /** How many items are sold out — shown once, not per item. */
  unavailableCount: z.number().int().min(0).default(0),
});
export type StorePage = z.infer<typeof StorePageSchema>;

/** What a vendor submits to open or edit a store. */
export const StoreDraftSchema = z.object({
  name: z.string().trim().min(2).max(120),
  type: StoreTypeSchema,
  description: z.string().trim().max(1000).default(''),
  phone: z.string().trim().min(6).max(20),
  address: z.string().trim().min(3).max(300),
  coordinate: CoordinateSchema,
  schedule: ScheduleSchema,
  categoryIds: z.array(UuidSchema).min(1, 'choose at least one category').max(5),
  onDemandOnly: z.boolean().default(false),
  prepBaseMinutes: z.number().int().min(5).max(200),
  logoUrl: z.string().url().or(z.literal('')).default(''),
  coverUrl: z.string().url().or(z.literal('')).default(''),
});
export type StoreDraft = z.infer<typeof StoreDraftSchema>;
