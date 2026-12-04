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
