/**
 * Database types for the schema in /supabase/migrations.
 *
 * They are maintained by hand next to the SQL rather than generated into the
 * repository, so a migration and its types always land in the same commit.
 */
export type Json = string | number | boolean | null | { [key: string]: Json } | Json[];

export type DbRole = 'member' | 'creator' | 'vendor' | 'moderator' | 'manager' | 'admin' | 'owner';

export type DbAccountStatus = 'active' | 'suspended' | 'deactivated' | 'deleted';
export type DbMediaKind = 'image' | 'document' | 'audio' | 'video';
/**
 * `media_assets.purpose`, added by 0132, and the same list the column checks.
 *
 * Declared here rather than imported from `lib/storage/media-contract`, because this
 * file describes the schema and must not acquire an interest in what the upload
 * client does with it. A purpose in one and not the other is a migration that forgot
 * to widen the check, and the client starts failing with 22023.
 */
export type DbMediaPurpose =
  | 'avatar'
  | 'cover'
  | 'project-cover'
  | 'project-image'
  | 'post-image'
  | 'comment-image'
  | 'chat-image'
  | 'product-image'
  | 'ad-creative'
  | 'other';
export type DbMediaProvider = 'imgbb' | 'external' | 'supabase';
export type DbReportStatus = 'open' | 'reviewing' | 'actioned' | 'dismissed';

export interface BillboardServedRow {
  id: string;
  placement:
    | 'sidebar_left_1'
    | 'sidebar_right_1'
    | 'sidebar_right_2'
    | 'feed_first'
    | 'feed_second'
    | 'post_comments_top'
    | 'post_footer'
    | 'mobile_pull'
    | 'mobile_popup'
    | 'mobile_slide';
  template: 'plain' | 'hero' | 'inline';
  body_markdown: string;
  body_html: string;
  image_url: string;
  image_alt: string;
  cta_label: string;
  cta_url: string;
  badge_label: string;
  accent_color: string;
  dismissible: boolean;
  priority_weight: number;
}

export type ProfileRow = {
  uid: string;
  username: string | null;
  display_name: string;
  bio: string;
  avatar_url: string;
  cover_url: string;
  location: string;
  website: string;
  skills: string[];
  interests: string[];
  language: string;
  role: DbRole;
  status: DbAccountStatus;
  onboarding_complete: boolean;
  email_verified: boolean;
  notifications: Json;
  privacy: Json;
  followers_count: number;
  following_count: number;
  posts_count: number;
  reputation: number;
  /**
   * The paid verification badge (migration 0208). Both columns are
   * server-owned: only `badge_admin_decide_application` writes them, and the
   * badge is active exactly while `verified_until` is still in the future, so
   * a lapse needs no scheduled job to notice it.
   */
  verified_until: string | null;
  /** When this member was first verified. A lapse does not clear it. */
  verified_since: string | null;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Only `uid` and `display_name` are genuinely required: every other member-
 * editable column has a database default or is nullable. The server owns
 * role, moderation, counters, verification and activity fields, and migration
 * 0037 intentionally withholds INSERT grants for them. Keeping this type to
 * the client grant surface prevents a new write payload from turning a valid
 * profile save into a production permission error.
 */
export type ProfileInsert = Pick<ProfileRow, 'uid' | 'display_name'> &
  Partial<
    Omit<
      ProfileRow,
      | 'uid'
      | 'display_name'
      | 'role'
      | 'status'
      | 'email_verified'
      | 'followers_count'
      | 'following_count'
      | 'posts_count'
      | 'reputation'
      | 'verified_until'
      | 'verified_since'
      | 'last_seen_at'
      | 'created_at'
      | 'updated_at'
    >
  >;

export type ProfileUpdate = Partial<
  Pick<
    ProfileRow,
    | 'username'
    | 'display_name'
    | 'bio'
    | 'avatar_url'
    | 'cover_url'
    | 'location'
    | 'website'
    | 'skills'
    | 'interests'
    | 'language'
    | 'onboarding_complete'
    | 'notifications'
    | 'privacy'
  >
>;

export type FollowRow = {
  follower_uid: string;
  followee_uid: string;
  created_at: string;
};

export type BlockRow = {
  blocker_uid: string;
  blocked_uid: string;
  reason: string;
  created_at: string;
};

export type MediaAssetRow = {
  id: string;
  owner_uid: string;
  provider: DbMediaProvider;
  kind: DbMediaKind;
  url: string;
  thumb_url: string;
  /** Write-only provider credential; excluded from browser SELECT grants. */
  delete_token?: string;
  width: number | null;
  height: number | null;
  bytes: number;
  mime_type: string;
  checksum: string;
  /** What the member was uploading it for. Provenance, not a permission. */
  purpose: DbMediaPurpose;
  created_at: string;
};

export type FeatureFlagRow = {
  key: string;
  enabled: boolean;
  audience: 'all' | 'staff' | 'vendor' | 'beta';
  description: string;
  updated_by: string | null;
  updated_at: string;
};

export type ReportRow = {
  id: string;
  reporter_uid: string;
  subject_type: string;
  subject_id: string;
  reason: string;
  details: string;
  status: DbReportStatus;
  handled_by: string | null;
  handled_at: string | null;
  created_at: string;
};

export type DbPostKind = 'post' | 'article' | 'question' | 'poll' | 'snippet' | 'media';
export type DbPostStatus = 'draft' | 'published' | 'archived' | 'removed';
export type DbVisibility = 'public' | 'followers' | 'private';

export type TagRow = {
  slug: string;
  label_en: string;
  label_bn: string;
  description: string;
  posts_count: number;
  created_at: string;
  updated_at: string;
  is_builtin: boolean;
  created_by: string | null;
};

export type TagFollowRow = {
  uid: string;
  tag_slug: string;
  created_at: string;
};

export type PostRow = {
  id: string;
  author_uid: string;
  kind: DbPostKind;
  status: DbPostStatus;
  visibility: DbVisibility;
  slug: string;
  title: string;
  body: string;
  excerpt: string;
  cover_url: string;
  language: string;
  code: string;
  code_language: string;
  reading_time: number;
  views_count: number;
  likes_count: number;
  comments_count: number;
  is_pinned: boolean;
  is_sensitive: boolean;
  allow_comments: boolean;
  channel_id?: string | null;
  published_at: string | null;
  edited_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  pin_rank: number | null;
  pinned_at: string | null;
};

export type PostInsert = Pick<PostRow, 'author_uid' | 'kind' | 'slug'> &
  Partial<
    Pick<
      PostRow,
      | 'id'
      | 'status'
      | 'visibility'
      | 'title'
      | 'body'
      | 'excerpt'
      | 'cover_url'
      | 'language'
      | 'code'
      | 'code_language'
      | 'reading_time'
      | 'is_sensitive'
      | 'allow_comments'
      | 'channel_id'
      | 'published_at'
    >
  >;

export type PostUpdate = Partial<
  Pick<
    PostRow,
    | 'kind'
    | 'status'
    | 'visibility'
    | 'slug'
    | 'title'
    | 'body'
    | 'excerpt'
    | 'cover_url'
    | 'language'
    | 'code'
    | 'code_language'
    | 'reading_time'
    | 'is_sensitive'
    | 'allow_comments'
    | 'channel_id'
    | 'published_at'
    | 'deleted_at'
  >
>;

export type PostTagRow = { post_id: string; tag_slug: string };
export type PostMediaRow = {
  post_id: string;
  media_id: string;
  position: number;
  alt_text: string;
};
export type PostMentionRow = { post_id: string; mentioned_uid: string };

export type PollOptionRow = {
  id: string;
  post_id: string;
  position: number;
  label: string;
  votes: number;
};

export type PollVoteRow = {
  post_id: string;
  voter_uid: string;
  option_id: string;
  created_at: string;
};

export type PostRevisionRow = {
  id: number;
  post_id: string;
  editor_uid: string;
  title: string;
  body: string;
  created_at: string;
};

export type FeedPreferencesRow = {
  uid: string;
  algorithm: 'ranked' | 'following' | 'latest';
  languages: string[];
  muted_tags: string[];
  show_sensitive: boolean;
  hide_seen: boolean;
  updated_at: string;
};

export type FeedSeenRow = { uid: string; post_id: string; seen_at: string };

export type TopicAffinityRow = {
  uid: string;
  tag_slug: string;
  score: number;
  updated_at: string;
};

export type FeedCandidateRow = {
  post_id: string;
  author_uid: string;
  published_at: string | null;
  likes_count: number;
  comments_count: number;
  views_count: number;
  language: string;
  is_sensitive: boolean;
  kind: DbPostKind;
  author_followed: boolean;
  affinity: number;
  already_seen: boolean;
  tags: string[];
  channel_id: string | null;
  channel_name: string | null;
  channel_slug: string | null;
  group_slug: string | null;
  group_name: string | null;
};

/** One row of `channel_post_block_many`: the verdict on a channel. */
export type ChannelPostBlockRow = {
  channel_id: string;
  block: string | null;
};

/** One row of `channel_post_counts`: the published posts of a channel. */
export type ChannelPostCountRow = {
  channel_id: string;
  post_count: number;
};

export type DbReaction =
  | 'like'
  | 'insightful'
  | 'celebrate'
  | 'support'
  | 'curious'
  | 'unicorn'
  | 'exploding_head'
  | 'raised_hands'
  | 'fire';

export type DbNotificationKind =
  | 'follow'
  | 'reaction'
  | 'comment'
  | 'reply'
  | 'mention'
  | 'mention_group'
  | 'bookmark'
  | 'share'
  | 'post_published'
  | 'message'
  | 'moderation'
  | 'order'
  | 'review'
  | 'payout'
  | 'course'
  | 'job'
  | 'event'
  | 'certificate'
  | 'group_invite'
  | 'feedback';

export type NotificationRow = {
  id: string;
  uid: string;
  actor_uid: string | null;
  kind: DbNotificationKind;
  post_id: string | null;
  comment_id: string | null;
  conversation_id: string | null;
  body: string;
  target_url?: string;
  seq?: number;
  read_at: string | null;
  created_at: string;
};

export type PostReactionRow = {
  post_id: string;
  uid: string;
  reaction: DbReaction;
  created_at: string;
};

export type CommentRow = {
  id: string;
  post_id: string;
  author_uid: string;
  parent_id: string | null;
  root_id: string | null;
  depth: number;
  body: string;
  status: DbPostStatus;
  likes_count: number;
  replies_count: number;
  is_answer: boolean;
  edited_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  /** The picture the member attached, or empty. Always an https address. */
  image_url: string;
  /** ImgBB's ~640px variant of the same picture. */
  image_thumb_url: string;
  image_alt: string;
  image_width: number | null;
  image_height: number | null;
};

export type CommentReactionRow = {
  comment_id: string;
  uid: string;
  reaction: DbReaction;
  created_at: string;
};

export type ReactionSummary = {
  total: number;
  counts: Partial<Record<DbReaction, number>>;
  viewerReactions: DbReaction[];
};

export type BookmarkCollectionRow = {
  id: string;
  uid: string;
  name: string;
  is_private: boolean;
  created_at: string;
};

export type BookmarkRow = {
  uid: string;
  post_id: string;
  collection_id: string | null;
  note: string;
  created_at: string;
};

export type PostShareRow = {
  id: string;
  post_id: string;
  uid: string | null;
  channel: string;
  created_at: string;
};

export type InteractionStateRow = {
  post_id: string;
  reaction: DbReaction | null;
  bookmarked: boolean;
};

export type ToggleReactionRow = { reacted: boolean; reaction: DbReaction; total: number };

export type ToggleCommentReactionRow = { reacted: boolean; total: number };

export type DbConversationKind = 'direct' | 'group';
export type DbMessageKind = 'text' | 'image' | 'audio' | 'video' | 'file' | 'snippet' | 'system';
export type DbMemberRole = 'owner' | 'admin' | 'member';

export type ConversationRow = {
  id: string;
  kind: DbConversationKind;
  title: string;
  avatar_url: string;
  created_by: string | null;
  direct_key: string | null;
  last_message_at: string | null;
  last_message_preview: string;
  created_at: string;
  updated_at: string;
};

export type ConversationMemberRow = {
  conversation_id: string;
  uid: string;
  role: DbMemberRole;
  joined_at: string;
  last_read_at: string;
  muted_until: string | null;
  left_at: string | null;
  is_pinned: boolean;
  is_archived: boolean;
  draft_body: string;
};

/** One emoji a member left on one message. */
export type MessageReactionRow = {
  message_id: string;
  uid: string;
  reaction: string;
  created_at: string;
};

/** The delivery and read marks a member gives one message. */
export type MessageReceiptRow = {
  message_id: string;
  uid: string;
  delivered_at: string;
  read_at: string | null;
};

export type MessagePinRow = {
  conversation_id: string;
  message_id: string;
  pinned_by: string;
  pinned_at: string;
};

/** A private bookmark: only its owner can see it. */
export type MessageStarRow = {
  uid: string;
  message_id: string;
  created_at: string;
};

/** A message as `conversation_messages` returns it: with its reactions, my
 * reactions, my receipt, my star, the pin state and the line it answers. */
export type ConversationMessageRow = {
  id: string;
  conversation_id: string;
  sender_uid: string | null;
  kind: DbMessageKind;
  body: string;
  media_url: string;
  media_name: string;
  code_language: string;
  reply_to: string | null;
  reply_body: string | null;
  reply_sender: string | null;
  edited_at: string | null;
  deleted_at: string | null;
  created_at: string;
  client_id?: string | null;
  reactions: Record<string, number>;
  my_reactions: string[];
  read_by: string[];
  starred: boolean;
  pinned: boolean;
};

export type ConversationStateRow = {
  is_member: boolean;
  muted: boolean;
  is_pinned: boolean;
  is_archived: boolean;
  draft_body: string;
  last_read_at: string;
};

export type ConversationPinRow = {
  message_id: string;
  body: string;
  sender_uid: string | null;
  media_name: string;
  kind: DbMessageKind;
  pinned_at: string;
  pinned_by: string;
};

export type SavedMessageRow = {
  message_id: string;
  conversation_id: string;
  body: string;
  media_name: string;
  kind: DbMessageKind;
  created_at: string;
};

export type MessageSearchRow = {
  message_id: string;
  conversation_id: string;
  sender_uid: string | null;
  body: string;
  created_at: string;
};

export type ToggleMessageReactionRow = {
  reacted: boolean;
  reaction: string;
  total: number;
};

export type MessageRow = {
  id: string;
  conversation_id: string;
  sender_uid: string | null;
  kind: DbMessageKind;
  body: string;
  media_url: string;
  media_name: string;
  code_language: string;
  reply_to: string | null;
  edited_at: string | null;
  deleted_at: string | null;
  created_at: string;
  client_id: string | null;
};

export type ConversationInboxRow = {
  id: string;
  kind: DbConversationKind;
  title: string;
  avatar_url: string;
  last_message_at: string | null;
  last_message_preview: string;
  unread_count: number;
  muted: boolean;
  other_uid: string | null;
  other_username: string | null;
  other_name: string | null;
  other_avatar: string | null;
};

export type DbGroupPrivacy = 'public' | 'private' | 'secret';
export type DbGroupRole = 'owner' | 'admin' | 'moderator' | 'member';
export type DbJoinStatus = 'pending' | 'approved' | 'rejected';
export type DbRsvpStatus = 'going' | 'interested' | 'declined';
export type DbEventMode = 'online' | 'in_person' | 'hybrid';

export type GroupRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  privacy: DbGroupPrivacy;
  avatar_url: string;
  cover_url: string;
  language: string;
  rules: string;
  owner_uid: string;
  members_count: number;
  posts_count: number;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
};

export type GroupMemberRow = {
  group_id: string;
  uid: string;
  role: DbGroupRole;
  joined_at: string;
  muted_until: string | null;
};

export type GroupJoinRequestRow = {
  group_id: string;
  uid: string;
  status: DbJoinStatus;
  message: string;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
};

export type ChannelRow = {
  id: string;
  group_id: string;
  slug: string;
  name: string;
  topic: string;
  position: number;
  is_read_only: boolean;
  created_at: string;
};

export type PageRow = {
  id: string;
  slug: string;
  name: string;
  category: string;
  about: string;
  avatar_url: string;
  cover_url: string;
  website: string;
  owner_uid: string;
  followers_count: number;
  is_verified: boolean;
  created_at: string;
  updated_at: string;
};

export type PageFollowerRow = { page_id: string; uid: string; created_at: string };

/** One row of `follow_suggestions()`: who to follow next, and why. */
export type FollowSuggestionRow = {
  uid: string;
  username: string;
  display_name: string;
  avatar_url: string;
  bio: string;
  location: string;
  followers_count: number;
  mutual_count: number;
  shared_skills: string[];
  reason: 'mutual' | 'skills' | 'city' | 'active';
};

/** One row of `profile_followers()` / `profile_following()` (0092). */
export type SocialProfileItemRow = {
  uid: string;
  username: string;
  display_name: string;
  avatar_url: string;
  bio: string;
  location: string;
  verified: boolean;
  viewer_follows: boolean;
  followed_at: string;
};

/** One row of `search_members_for_chat()` (0092). */
export type ChatMemberCandidateRow = {
  uid: string;
  username: string;
  display_name: string;
  avatar_url: string;
  bio: string;
  location: string;
  is_following: boolean;
  verified: boolean;
};

/** One row of `my_push_subscriptions()`: a device that asked to be woken. */
export type PushSubscriptionRow = {
  endpoint: string;
  user_agent: string;
  language: string;
  created_at: string;
};

/**
 * One row of `my_push_devices()` (0072): the same device, plus whether it can
 * still be woken. `dead` means the push service answered 404/410 — the browser
 * threw its keys away and only that browser can put them back. `invalid` means
 * the recorded keys were refused, which the member fixes by opening that browser.
 */
export type PushDeviceRow = {
  endpoint: string;
  user_agent: string;
  language: string;
  created_at: string;
  last_used_at: string | null;
  state: 'live' | 'invalid' | 'dead';
};

/** One row of `my_fcm_devices()` (0085). */
export type FcmDeviceRow = {
  token_hash: string;
  platform: 'web' | 'android' | 'ios';
  user_agent: string;
  language: string;
  created_at: string;
  last_used_at: string | null;
  state: 'live' | 'invalid' | 'dead';
};

export type EventRow = {
  id: string;
  slug: string;
  title: string;
  description: string;
  mode: DbEventMode;
  venue: string;
  city: string;
  join_url: string;
  cover_url: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  capacity: number | null;
  host_uid: string;
  group_id: string | null;
  page_id: string | null;
  going_count: number;
  is_cancelled: boolean;
  created_at: string;
  updated_at: string;
};

export type EventRsvpRow = {
  event_id: string;
  uid: string;
  status: DbRsvpStatus;
  created_at: string;
};

export type GroupDirectoryRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  privacy: DbGroupPrivacy;
  avatar_url: string;
  members_count: number;
  posts_count: number;
  my_role: DbGroupRole | null;
  request_status: DbJoinStatus | null;
};

export type EventCalendarRow = {
  id: string;
  slug: string;
  title: string;
  mode: DbEventMode;
  venue: string;
  city: string;
  cover_url: string;
  starts_at: string;
  ends_at: string;
  capacity: number | null;
  going_count: number;
  group_id: string | null;
  page_id: string | null;
  my_status: DbRsvpStatus | null;
  timezone: string;
};

export type EventDetailRow = EventCalendarRow & {
  description: string;
  join_url: string;
  is_cancelled: boolean;
  host_uid: string;
};

export type DbJobType = 'full_time' | 'part_time' | 'contract' | 'internship';
export type DbWorkMode = 'onsite' | 'remote' | 'hybrid';
export type DbListingStatus = 'draft' | 'open' | 'paused' | 'closed';
export type DbApplicationStatus =
  | 'submitted'
  | 'reviewing'
  | 'shortlisted'
  | 'rejected'
  | 'hired'
  | 'withdrawn';
export type DbExperienceLevel = 'entry' | 'junior' | 'mid' | 'senior' | 'lead';
export type DbSketchLanguage = 'javascript' | 'typescript' | 'html' | 'css' | 'sql';

export type JobRow = {
  id: string;
  slug: string;
  title: string;
  company: string;
  company_page_id: string | null;
  description: string;
  job_type: DbJobType;
  work_mode: DbWorkMode;
  level: DbExperienceLevel;
  city: string;
  country: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string;
  salary_period: string;
  skills: string[];
  apply_url: string;
  status: DbListingStatus;
  poster_uid: string;
  applications_count: number;
  views_count: number;
  expires_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

export type GigRow = {
  id: string;
  slug: string;
  title: string;
  description: string;
  budget_min: number | null;
  budget_max: number | null;
  currency: string;
  is_hourly: boolean;
  duration_days: number | null;
  skills: string[];
  status: DbListingStatus;
  client_uid: string;
  proposals_count: number;
  /** An ImgBB-hosted cover (migration 0128), or '' for none. */
  cover_url: string;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * An application, as `job_application_queue()` returns it (0113): the row plus
 * the applicant's public card. The table has no name or avatar columns — the
 * queue RPC joins them and derives `verified` from `role`, because `profiles`
 * has no `verified` column to select.
 */
export type JobApplicationRow = {
  id: string;
  job_id: string;
  applicant_uid: string;
  applicant_name: string;
  username: string;
  display_name: string;
  avatar_url: string;
  verified: boolean;
  phone: string;
  email: string;
  location: string;
  years_experience: number | null;
  education: string;
  expected_salary_poisha: number | null;
  portfolio_url: string;
  linkedin_url: string;
  notice_period: string;
  skills: string[];
  certification_image_urls: string[];
  cover_letter: string;
  resume_url: string;
  status: DbApplicationStatus;
  rejection_reason: string;
  decided_at: string | null;
  created_at: string;
};

export type MyJobApplicationRow = {
  id: string;
  job_id: string;
  job_slug: string;
  job_title: string;
  company: string;
  job_status: DbListingStatus;
  expires_at: string | null;
  applicant_name: string;
  cover_letter: string;
  resume_url: string;
  portfolio_url: string;
  linkedin_url: string;
  location: string;
  years_experience: number | null;
  education: string;
  expected_salary_poisha: number | null;
  notice_period: string;
  skills: string[];
  certification_image_urls: string[];
  status: DbApplicationStatus;
  rejection_reason: string;
  decided_at: string | null;
  created_at: string;
};

/**
 * A proposal, as `gig_proposal_queue()` returns it (0112): the bid row plus the
 * freelancer's public card. The table itself has no name or avatar columns —
 * the queue RPC joins them and derives `verified` from `role`.
 */
export type GigProposalRow = {
  id: string;
  gig_id: string;
  freelancer_uid: string;
  username: string;
  display_name: string;
  avatar_url: string;
  verified: boolean;
  pitch: string;
  bid_amount: number;
  delivery_days: number;
  status: DbApplicationStatus;
  created_at: string;
};

export type ProjectRow = {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  repo_url: string;
  demo_url: string;
  cover_url: string;
  tech: string[];
  license: string;
  looking_for_contributors: boolean;
  owner_uid: string;
  stars_count: number;
  created_at: string;
  updated_at: string;
};

export type ProjectStarRow = { project_id: string; uid: string; created_at: string };

/**
 * One screenshot on a project, pointing at the same `media_assets` row a post
 * image points at. The bytes live at the external host; this is the reference,
 * the order and the caption. Added by migration 0064.
 */
export type ProjectMediaRow = {
  project_id: string;
  media_id: string;
  position: number;
  alt_text: string;
};

export type PlaygroundSketchRow = {
  id: string;
  uid: string;
  title: string;
  language: DbSketchLanguage;
  code: string;
  is_public: boolean;
  forked_from: string | null;
  created_at: string;
  updated_at: string;
};

export type JobBoardRow = {
  id: string;
  slug: string;
  title: string;
  company: string;
  job_type: DbJobType;
  work_mode: DbWorkMode;
  level: DbExperienceLevel;
  city: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string;
  salary_period: string;
  skills: string[];
  applications_count: number;
  published_at: string | null;
  my_status: DbApplicationStatus | null;
};

export type JobDetailRow = {
  id: string;
  slug: string;
  title: string;
  company: string;
  description: string;
  job_type: DbJobType;
  work_mode: DbWorkMode;
  level: DbExperienceLevel;
  city: string;
  country: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string;
  salary_period: string;
  skills: string[];
  apply_url: string;
  /** An ImgBB-hosted cover (migration 0128), or '' for none. */
  cover_url: string;
  status: DbListingStatus;
  applications_count: number;
  published_at: string | null;
  expires_at: string | null;
  poster_uid: string;
  my_status: DbApplicationStatus | null;
};

export type DbCourseLevel = 'beginner' | 'intermediate' | 'advanced';
export type DbCourseStatus = 'draft' | 'published' | 'archived';
export type DbLessonKind = 'reading' | 'video' | 'exercise' | 'quiz';
export type DbEnrollmentStatus = 'active' | 'completed' | 'dropped';
export type DbQuestionKind = 'single' | 'multiple' | 'boolean';

export type CourseRow = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  description: string;
  cover_url: string;
  level: DbCourseLevel;
  language: string;
  tags: string[];
  outcomes: string[];
  prerequisites: string[];
  duration_minutes: number;
  lesson_count: number;
  enrolled_count: number;
  pass_mark: number;
  grants_certificate: boolean;
  instructor_uid: string;
  status: DbCourseStatus;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

export type CourseModuleRow = {
  id: string;
  course_id: string;
  title: string;
  summary: string;
  position: number;
  created_at: string;
};

export type LessonRow = {
  id: string;
  course_id: string;
  module_id: string | null;
  slug: string;
  title: string;
  kind: DbLessonKind;
  body: string;
  video_url: string;
  duration_minutes: number;
  position: number;
  is_preview: boolean;
  created_at: string;
  updated_at: string;
};

export type EnrollmentRow = {
  id: string;
  course_id: string;
  uid: string;
  status: DbEnrollmentStatus;
  progress: number;
  last_lesson_id: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type LessonProgressRow = {
  id: string;
  lesson_id: string;
  course_id: string;
  uid: string;
  seconds_spent: number;
  completed_at: string | null;
};

export type QuizRow = {
  id: string;
  course_id: string;
  lesson_id: string | null;
  title: string;
  instructions: string;
  time_limit_minutes: number | null;
  max_attempts: number;
  created_at: string;
};

export type QuizQuestionRow = {
  id: string;
  quiz_id: string;
  prompt: string;
  kind: DbQuestionKind;
  marks: number;
  explanation: string;
  position: number;
};

/** The answer key column is revoked from clients, so it is absent here. */
export type QuizOptionRow = {
  id: string;
  question_id: string;
  label: string;
  position: number;
};

export type QuizAttemptRow = {
  id: string;
  quiz_id: string;
  uid: string;
  score: number;
  earned_marks: number;
  total_marks: number;
  passed: boolean;
  answers: Record<string, string[]>;
  created_at: string;
};

export type CertificateRow = {
  id: string;
  code: string;
  course_id: string;
  uid: string;
  recipient_name: string;
  course_title: string;
  score: number;
  issued_at: string;
  revoked_at: string | null;
  revoke_reason: string;
};

export type CourseCatalogRow = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  cover_url: string;
  level: DbCourseLevel;
  language: string;
  tags: string[];
  duration_minutes: number;
  lesson_count: number;
  enrolled_count: number;
  instructor_uid: string;
  my_progress: number | null;
  my_status: DbEnrollmentStatus | null;
  has_certificate: boolean;
};

export type CourseOutlineRow = {
  lesson_id: string;
  lesson_slug: string;
  title: string;
  kind: DbLessonKind;
  duration_minutes: number;
  position: number;
  module_title: string;
  is_preview: boolean;
  body: string;
  completed: boolean;
};

export type QuizPaperRow = {
  question_id: string;
  prompt: string;
  kind: DbQuestionKind;
  marks: number;
  position: number;
  option_id: string;
  label: string;
  option_position: number;
};

export type GradeResultRow = {
  score: number;
  earned_marks: number;
  total_marks: number;
  passed: boolean;
  certificate_code: string | null;
};

export type CertificateVerificationRow = {
  code: string;
  recipient_name: string;
  course_title: string;
  course_slug: string;
  score: number;
  issued_at: string;
  revoked: boolean;
};

export type SearchKind = 'post' | 'person' | 'group' | 'course' | 'job' | 'project';

export type SearchResultRow = {
  kind: SearchKind;
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  image_url: string;
  rank: number;
  created_at: string;
  /**
   * 0209: a person row carries the member's own badge expiry, a post row carries
   * its author's, every other kind carries null. Additive on purpose: consumers
   * that never learned the column exist keep working.
   */
  verified_until: string | null;
};

export type SearchSuggestionRow = {
  kind: SearchKind;
  slug: string;
  title: string;
};

export type RichSearchSuggestionRow = {
  kind: SearchKind;
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  image_url: string;
};

export type TrendingSearchRow = {
  term: string;
  uses: number;
};

export type SearchLogRow = {
  id: string;
  term: string;
  result_count: number;
  searched_at: string;
};

export type DbShopStatus = 'pending' | 'active' | 'suspended' | 'closed';
export type DbProductStatus = 'draft' | 'active' | 'out_of_stock' | 'archived';
export type DbOrderStatus =
  | 'pending'
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refunded';
export type DbPaymentMethod = 'cash_on_delivery' | 'bkash' | 'nagad' | 'card' | 'bank';
export type DbPaymentStatus = 'unpaid' | 'pending' | 'paid' | 'refunded' | 'failed';

export type ShopRow = {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  about: string;
  logo_url: string;
  owner_uid: string;
  status: DbShopStatus;
  city: string;
  shipping_flat: number;
  free_shipping_over: number | null;
  rating_sum: number;
  rating_count: number;
  orders_count: number;
  created_at: string;
  updated_at: string;
};

export type ProductRow = {
  id: string;
  shop_id: string;
  slug: string;
  title: string;
  summary: string;
  description: string;
  images: string[];
  category: string;
  tags: string[];
  price: number;
  price_original: number | null;
  currency: string;
  stock: number;
  is_digital: boolean;
  max_per_order: number;
  status: DbProductStatus;
  rating_sum: number;
  rating_count: number;
  sold_count: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

export type CartRow = {
  id: string;
  uid: string;
  created_at: string;
  updated_at: string;
};

export type CartItemRow = {
  id: string;
  cart_id: string;
  product_id: string;
  quantity: number;
  added_at: string;
};

export type AddressRow = {
  id: string;
  uid: string;
  label: string;
  recipient: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  district: string;
  postcode: string;
  is_default: boolean;
  created_at: string;
};

export type OrderRow = {
  id: string;
  code: string;
  uid: string;
  shop_id: string;
  status: DbOrderStatus;
  payment_method: DbPaymentMethod;
  payment_status: DbPaymentStatus;
  subtotal: number;
  shipping: number;
  discount: number;
  total: number;
  currency: string;
  recipient: string;
  phone: string;
  address_line: string;
  city: string;
  note: string;
  placed_at: string;
  confirmed_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string;
  updated_at: string;
};

export type OrderItemRow = {
  id: string;
  order_id: string;
  product_id: string;
  title: string;
  unit_price: number;
  quantity: number;
  line_total: number;
};

export type WishlistItemRow = {
  uid: string;
  product_id: string;
  added_at: string;
};

export type ProductReviewRow = {
  id: string;
  product_id: string;
  uid: string;
  order_id: string;
  rating: number;
  body: string;
  created_at: string;
};

export type CartLineRow = {
  product_id: string;
  slug: string;
  title: string;
  image_url: string;
  unit_price: number;
  currency: string;
  quantity: number;
  available: number;
  line_total: number;
  shop_id: string;
  shop_name: string;
  in_stock: boolean;
};

export type CatalogProductRow = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  image_url: string;
  price: number;
  price_original: number | null;
  currency: string;
  stock: number;
  is_digital: boolean;
  category: string;
  rating_sum: number;
  rating_count: number;
  sold_count: number;
  shop_id: string;
  shop_name: string;
  shop_slug: string;
  wishlisted: boolean;
};

export type MyOrderRow = {
  id: string;
  code: string;
  status: DbOrderStatus;
  payment_status: DbPaymentStatus;
  payment_method: DbPaymentMethod;
  total: number;
  currency: string;
  item_count: number;
  shop_name: string;
  placed_at: string;
  can_cancel: boolean;
  can_review: boolean;
};

export type PlacedOrderRow = {
  order_id: string;
  code: string;
  total: number;
};

export type DbLedgerKind = 'sale' | 'commission' | 'refund' | 'payout' | 'adjustment';
export type DbPayoutStatus = 'requested' | 'approved' | 'paid' | 'rejected';

export type PayoutAccountRow = {
  id: string;
  shop_id: string;
  method: DbPaymentMethod;
  account_name: string;
  account_ref: string;
  bank_name: string;
  branch: string;
  is_default: boolean;
  created_at: string;
};

export type ShopLedgerRow = {
  id: string;
  shop_id: string;
  order_id: string | null;
  payout_id: string | null;
  kind: DbLedgerKind;
  amount: number;
  memo: string;
  created_at: string;
};

export type PayoutRow = {
  id: string;
  shop_id: string;
  account_id: string;
  amount: number;
  status: DbPayoutStatus;
  reference: string;
  note: string;
  requested_at: string;
  decided_at: string | null;
  decided_by: string | null;
};

export type MyShopRow = {
  id: string;
  slug: string;
  name: string;
  status: DbShopStatus;
  logo_url: string;
  commission_bps: number;
  shipping_flat: number;
  free_shipping_over: number | null;
  rating_sum: number;
  rating_count: number;
  orders_count: number;
  product_count: number;
  open_orders: number;
  balance: number;
  lifetime_sales: number;
  suspension_reason: string;
};

export type ShopOrderRow = {
  id: string;
  code: string;
  status: DbOrderStatus;
  payment_status: DbPaymentStatus;
  payment_method: DbPaymentMethod;
  total: number;
  currency: string;
  item_count: number;
  recipient: string;
  phone: string;
  address_line: string;
  city: string;
  placed_at: string;
  next_statuses: DbOrderStatus[];
};

export type ShopProductRow = {
  id: string;
  slug: string;
  title: string;
  status: DbProductStatus;
  price: number;
  currency: string;
  stock: number;
  is_digital: boolean;
  sold_count: number;
  rating_sum: number;
  rating_count: number;
  updated_at: string;
};

export type LedgerEntryRow = {
  id: string;
  kind: DbLedgerKind;
  amount: number;
  memo: string;
  created_at: string;
};

export type ShopPayoutRow = {
  id: string;
  amount: number;
  status: DbPayoutStatus;
  reference: string;
  requested_at: string;
  decided_at: string | null;
  method: DbPaymentMethod;
  account_tail: string;
};

export type DbAdStatus =
  | 'draft'
  | 'pending_review'
  | 'active'
  | 'paused'
  | 'rejected'
  | 'completed';
export type DbAdPlacement = 'feed' | 'sidebar' | 'shop' | 'search' | 'article';
export type DbAdLayout = 'banner' | 'card' | 'compact' | 'native' | 'spotlight' | 'inline_article';
export type DbAdPlatform = 'web' | 'android';
export type DbAdPricing = 'cpm' | 'cpc';
export type DbAdEventKind = 'impression' | 'click';
export type DbAdWalletKind = 'topup' | 'spend' | 'refund' | 'adjustment';

export type AdCampaignRow = {
  id: string;
  owner_uid: string;
  name: string;
  status: DbAdStatus;
  pricing: DbAdPricing;
  bid: number;
  daily_budget: number;
  total_budget: number;
  spent: number;
  starts_at: string;
  ends_at: string | null;
  target_cities: string[];
  target_topics: string[];
  target_language: string;
  review_note: string;
  created_at: string;
  updated_at: string;
};

export type AdCreativeRow = {
  id: string;
  campaign_id: string;
  placement: DbAdPlacement;
  headline: string;
  body: string;
  image_url: string;
  thumb_url: string;
  image_alt: string;
  cta_label: string;
  target_url: string;
  layout: DbAdLayout;
  accent_color: string;
  badge_label: string;
  platforms: DbAdPlatform[];
  is_enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type AdWalletEntryRow = {
  id: string;
  owner_uid: string;
  campaign_id: string | null;
  kind: DbAdWalletKind;
  amount: number;
  memo: string;
  reference: string;
  created_at: string;
};

export type AdEventRow = {
  id: string;
  creative_id: string;
  campaign_id: string;
  uid: string | null;
  kind: DbAdEventKind;
  placement: DbAdPlacement;
  cost: number;
  bucket: string;
  created_at: string;
};

export type AdDailyStatRow = {
  campaign_id: string;
  creative_id: string;
  day: string;
  impressions: number;
  clicks: number;
  spend: number;
};

export type ServedAdRow = {
  creative_id: string;
  campaign_id: string;
  headline: string;
  body: string;
  image_url: string;
  thumb_url?: string;
  image_alt?: string;
  cta_label: string;
  target_url: string;
  placement: DbAdPlacement;
  layout?: DbAdLayout;
  accent_color?: string;
  badge_label?: string;
  match_reason?: string;
  why_shown?: string;
  quality_score?: number;
  effective_ecpm?: number;
  is_fallback?: boolean;
  objective?: string;
  secondary_cta_label?: string;
  secondary_cta_url?: string;
  advertiser_name?: string;
  verified_advertiser?: boolean;
  sponsored_sublabel?: string;
};

export type MyCampaignRow = {
  id: string;
  name: string;
  status: DbAdStatus;
  pricing: DbAdPricing;
  bid: number;
  total_budget: number;
  daily_budget: number;
  spent: number;
  starts_at: string;
  ends_at: string | null;
  review_note: string;
  creative_count: number;
  impressions: number;
  clicks: number;
  spend_today: number;
};

export type CampaignCreativeRow = {
  id: string;
  placement: DbAdPlacement;
  headline: string;
  body: string;
  image_url: string;
  thumb_url?: string;
  image_alt?: string;
  cta_label: string;
  target_url: string;
  layout?: DbAdLayout;
  accent_color?: string;
  badge_label?: string;
  platforms?: DbAdPlatform[];
  is_enabled: boolean;
  impressions: number;
  clicks: number;
  spend: number;
};

export type CampaignDayRow = {
  day: string;
  impressions: number;
  clicks: number;
  spend: number;
};

export type AdWalletHistoryRow = {
  id: string;
  kind: DbAdWalletKind;
  amount: number;
  memo: string;
  reference: string;
  created_at: string;
};

export type DbModerationAction =
  | 'dismiss'
  | 'warn'
  | 'hide_content'
  | 'restore_content'
  | 'suspend_account'
  | 'restore_account'
  | 'ban_account';

export type PluginRow = {
  key: string;
  label: string;
  description: string;
  module: string;
  enabled: boolean;
  audience: string;
  is_core: boolean;
  depends_on: string[];
  rollout_percent: number;
  blocked_by: string[];
  updated_at: string;
};

export type RolePermissionRow = {
  role: DbRole;
  permission: string;
};

export type AdminSettingRow = {
  key: string;
  value: unknown;
  label: string;
  visibility: 'public' | 'staff';
  updated_by: string | null;
  updated_at: string;
};

export type ModerationActionRow = {
  id: string;
  actor_uid: string;
  report_id: string | null;
  subject_type: string;
  subject_id: string;
  action: DbModerationAction;
  reason: string;
  created_at: string;
};

export type ModerationQueueRow = {
  id: string;
  subject_type: string;
  subject_id: string;
  reason: string;
  details: string;
  status: DbReportStatus;
  reporter_uid: string;
  assigned_to: string | null;
  resolution: string;
  report_count: number;
  created_at: string;
};

/** The caller's own report, or an action on their own content; never includes reporter identity. */
export type MyModerationHistoryRow = {
  id: string;
  created_at: string;
  subject_type: string;
  subject_id: string;
  event_type: 'reporter' | 'subject';
  reason: string;
  details: string;
  status: DbReportStatus;
  action: string | null;
  resolution: string;
  handled_at: string | null;
};

export type AdminOverviewRow = {
  members_total: number;
  members_today: number;
  posts_total: number;
  posts_today: number;
  open_reports: number;
  shops_pending: number;
  campaigns_pending: number;
  plugins_enabled: number;
  plugins_total: number;
};

export type AdminPersonRow = {
  uid: string;
  username: string | null;
  display_name: string;
  role: DbRole;
  status: DbAccountStatus;
  created_at: string;
};

export type AuditEntryRow = {
  id: number;
  actor_uid: string | null;
  action: string;
  subject: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type DbReportKind = 'overview' | 'growth' | 'revenue' | 'moderation' | 'ads';

export type GrowthRow = {
  day: string;
  new_members: number;
  new_posts: number;
  active_members: number;
};

export type RevenueRow = {
  day: string;
  orders_count: number;
  gross_sales: number;
  commission: number;
  ad_spend: number;
  platform_total: number;
};

export type ModerationStatRow = {
  day: string;
  reports_opened: number;
  reports_resolved: number;
  actions_taken: number;
  median_hours: number;
};

export type RetentionRow = {
  cohort_week: string;
  cohort_size: number;
  week_offset: number;
  retained: number;
};

export type TopContentRow = {
  post_id: string;
  slug: string;
  title: string;
  likes_count: number;
  comments_count: number;
  created_at: string;
};

export type ReportSnapshotRow = {
  id: string;
  kind: DbReportKind;
  title: string;
  period_from: string;
  period_to: string;
  created_by: string | null;
  created_at: string;
};

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: ProfileRow;
        Insert: ProfileInsert;
        Update: ProfileUpdate;
        Relationships: [];
      };
      reserved_usernames: {
        Row: { username: string; reason: string; created_at: string };
        Insert: { username: string; reason?: string };
        Update: { reason?: string };
        Relationships: [];
      };
      follows: {
        Row: FollowRow;
        Insert: Pick<FollowRow, 'follower_uid' | 'followee_uid'>;
        Update: Partial<FollowRow>;
        Relationships: [];
      };
      blocks: {
        Row: BlockRow;
        Insert: Pick<BlockRow, 'blocker_uid' | 'blocked_uid'> & { reason?: string };
        Update: { reason?: string };
        Relationships: [];
      };
      media_assets: {
        Row: MediaAssetRow;
        Insert: Omit<MediaAssetRow, 'id' | 'created_at'> & { id?: string };
        Update: Partial<Omit<MediaAssetRow, 'id' | 'owner_uid' | 'created_at'>>;
        Relationships: [];
      };
      feature_flags: {
        Row: FeatureFlagRow;
        Insert: Pick<FeatureFlagRow, 'key'> & Partial<FeatureFlagRow>;
        Update: Partial<Omit<FeatureFlagRow, 'key'>>;
        Relationships: [];
      };
      tags: {
        Row: TagRow;
        Insert: Pick<TagRow, 'slug' | 'label_en'> & Partial<TagRow>;
        Update: Partial<Omit<TagRow, 'slug'>>;
        Relationships: [];
      };
      tag_follows: {
        Row: TagFollowRow;
        Insert: Pick<TagFollowRow, 'uid' | 'tag_slug'> & Partial<TagFollowRow>;
        Update: Partial<Omit<TagFollowRow, 'uid' | 'tag_slug'>>;
        Relationships: [];
      };
      posts: {
        Row: PostRow;
        Insert: PostInsert;
        Update: PostUpdate;
        Relationships: [];
      };
      post_tags: {
        Row: PostTagRow;
        Insert: PostTagRow;
        Update: Partial<PostTagRow>;
        Relationships: [];
      };
      post_media: {
        Row: PostMediaRow;
        Insert: Pick<PostMediaRow, 'post_id' | 'media_id'> & Partial<PostMediaRow>;
        Update: Partial<PostMediaRow>;
        Relationships: [];
      };
      post_mentions: {
        Row: PostMentionRow;
        Insert: PostMentionRow;
        Update: Partial<PostMentionRow>;
        Relationships: [];
      };
      poll_options: {
        Row: PollOptionRow;
        Insert: Pick<PollOptionRow, 'post_id' | 'position' | 'label'> & { id?: string };
        Update: Partial<Pick<PollOptionRow, 'label' | 'position'>>;
        Relationships: [];
      };
      poll_votes: {
        Row: PollVoteRow;
        Insert: Pick<PollVoteRow, 'post_id' | 'voter_uid' | 'option_id'>;
        Update: Partial<PollVoteRow>;
        Relationships: [];
      };
      post_revisions: {
        Row: PostRevisionRow;
        Insert: Pick<PostRevisionRow, 'post_id' | 'editor_uid'> & Partial<PostRevisionRow>;
        Update: Partial<PostRevisionRow>;
        Relationships: [];
      };
      feed_preferences: {
        Row: FeedPreferencesRow;
        Insert: Pick<FeedPreferencesRow, 'uid'> & Partial<FeedPreferencesRow>;
        Update: Partial<Omit<FeedPreferencesRow, 'uid'>>;
        Relationships: [];
      };
      feed_seen: {
        Row: FeedSeenRow;
        Insert: Pick<FeedSeenRow, 'uid' | 'post_id'>;
        Update: Partial<FeedSeenRow>;
        Relationships: [];
      };
      topic_affinity: {
        Row: TopicAffinityRow;
        Insert: Pick<TopicAffinityRow, 'uid' | 'tag_slug'> & Partial<TopicAffinityRow>;
        Update: Partial<TopicAffinityRow>;
        Relationships: [];
      };
      jobs: {
        Row: JobRow;
        Insert: Pick<JobRow, 'slug' | 'title' | 'company' | 'poster_uid'> & Partial<JobRow>;
        Update: Partial<Omit<JobRow, 'id' | 'created_at' | 'applications_count' | 'views_count'>>;
        Relationships: [];
      };
      gigs: {
        Row: GigRow;
        Insert: Pick<GigRow, 'slug' | 'title' | 'client_uid'> & Partial<GigRow>;
        Update: Partial<Omit<GigRow, 'id' | 'created_at' | 'proposals_count'>>;
        Relationships: [];
      };
      job_applications: {
        Row: JobApplicationRow;
        Insert: Pick<JobApplicationRow, 'job_id' | 'applicant_uid'> & Partial<JobApplicationRow>;
        Update: Partial<Pick<JobApplicationRow, 'status'>>;
        Relationships: [];
      };
      gig_proposals: {
        Row: GigProposalRow;
        Insert: Pick<
          GigProposalRow,
          'gig_id' | 'freelancer_uid' | 'pitch' | 'bid_amount' | 'delivery_days'
        >;
        Update: Partial<Pick<GigProposalRow, 'status'>>;
        Relationships: [];
      };
      projects: {
        Row: ProjectRow;
        Insert: Pick<ProjectRow, 'slug' | 'name' | 'owner_uid'> & Partial<ProjectRow>;
        Update: Partial<Omit<ProjectRow, 'id' | 'created_at' | 'stars_count'>>;
        Relationships: [];
      };
      project_stars: {
        Row: ProjectStarRow;
        Insert: Pick<ProjectStarRow, 'project_id' | 'uid'>;
        Update: Partial<ProjectStarRow>;
        Relationships: [];
      };
      project_media: {
        Row: ProjectMediaRow;
        Insert: Pick<ProjectMediaRow, 'project_id' | 'media_id'> & Partial<ProjectMediaRow>;
        /**
         * Only the order and the caption are writable, because that is all
         * migration 0064 grants: `revoke`d at the table level and granted back
         * per column. Repointing a foreign key would move a picture into a
         * project its uploader does not own, so the type refuses it here and the
         * database refuses it besides.
         */
        Update: Partial<Pick<ProjectMediaRow, 'position' | 'alt_text'>>;
        Relationships: [];
      };
      courses: {
        Row: CourseRow;
        Insert: Pick<CourseRow, 'slug' | 'title' | 'instructor_uid'> & Partial<CourseRow>;
        Update: Partial<
          Omit<
            CourseRow,
            'id' | 'created_at' | 'lesson_count' | 'duration_minutes' | 'enrolled_count'
          >
        >;
        Relationships: [];
      };
      course_modules: {
        Row: CourseModuleRow;
        Insert: Pick<CourseModuleRow, 'course_id' | 'title' | 'position'> &
          Partial<CourseModuleRow>;
        Update: Partial<Omit<CourseModuleRow, 'id' | 'course_id' | 'created_at'>>;
        Relationships: [];
      };
      lessons: {
        Row: LessonRow;
        Insert: Pick<LessonRow, 'course_id' | 'slug' | 'title' | 'position'> & Partial<LessonRow>;
        Update: Partial<Omit<LessonRow, 'id' | 'course_id' | 'created_at'>>;
        Relationships: [];
      };
      enrollments: {
        Row: EnrollmentRow;
        Insert: Pick<EnrollmentRow, 'course_id' | 'uid'> & Partial<EnrollmentRow>;
        Update: Partial<Pick<EnrollmentRow, 'last_lesson_id'>>;
        Relationships: [];
      };
      lesson_progress: {
        Row: LessonProgressRow;
        Insert: Pick<LessonProgressRow, 'lesson_id' | 'course_id' | 'uid'> &
          Partial<LessonProgressRow>;
        Update: Partial<Pick<LessonProgressRow, 'seconds_spent'>>;
        Relationships: [];
      };
      quizzes: {
        Row: QuizRow;
        Insert: Pick<QuizRow, 'course_id' | 'title'> & Partial<QuizRow>;
        Update: Partial<Omit<QuizRow, 'id' | 'course_id' | 'created_at'>>;
        Relationships: [];
      };
      quiz_questions: {
        Row: QuizQuestionRow;
        Insert: Pick<QuizQuestionRow, 'quiz_id' | 'prompt' | 'position'> & Partial<QuizQuestionRow>;
        Update: Partial<Omit<QuizQuestionRow, 'id' | 'quiz_id'>>;
        Relationships: [];
      };
      quiz_options: {
        Row: QuizOptionRow;
        Insert: Pick<QuizOptionRow, 'question_id' | 'label' | 'position'>;
        Update: Partial<Pick<QuizOptionRow, 'label' | 'position'>>;
        Relationships: [];
      };
      quiz_attempts: {
        Row: QuizAttemptRow;
        Insert: Pick<QuizAttemptRow, 'quiz_id' | 'uid'> & Partial<QuizAttemptRow>;
        Update: Partial<Pick<QuizAttemptRow, 'score'>>;
        Relationships: [];
      };
      certificates: {
        Row: CertificateRow;
        Insert: Pick<CertificateRow, 'code' | 'course_id' | 'uid'> & Partial<CertificateRow>;
        Update: Partial<Pick<CertificateRow, 'revoked_at' | 'revoke_reason'>>;
        Relationships: [];
      };
      shops: {
        Row: ShopRow;
        Insert: Pick<ShopRow, 'slug' | 'name' | 'owner_uid'> & Partial<ShopRow>;
        Update: Partial<
          Omit<ShopRow, 'id' | 'created_at' | 'rating_sum' | 'rating_count' | 'orders_count'>
        >;
        Relationships: [];
      };
      products: {
        Row: ProductRow;
        Insert: Pick<ProductRow, 'shop_id' | 'slug' | 'title' | 'price'> & Partial<ProductRow>;
        Update: Partial<
          Omit<ProductRow, 'id' | 'created_at' | 'rating_sum' | 'rating_count' | 'sold_count'>
        >;
        Relationships: [];
      };
      carts: {
        Row: CartRow;
        Insert: Pick<CartRow, 'uid'> & Partial<CartRow>;
        Update: Partial<Pick<CartRow, 'updated_at'>>;
        Relationships: [];
      };
      cart_items: {
        Row: CartItemRow;
        Insert: Pick<CartItemRow, 'cart_id' | 'product_id' | 'quantity'> & Partial<CartItemRow>;
        Update: Partial<Pick<CartItemRow, 'quantity'>>;
        Relationships: [];
      };
      addresses: {
        Row: AddressRow;
        Insert: Pick<AddressRow, 'uid' | 'recipient' | 'phone' | 'line1' | 'city'> &
          Partial<AddressRow>;
        Update: Partial<Omit<AddressRow, 'id' | 'uid' | 'created_at'>>;
        Relationships: [];
      };
      orders: {
        Row: OrderRow;
        Insert: Pick<OrderRow, 'code' | 'uid' | 'shop_id' | 'subtotal' | 'total'> &
          Partial<OrderRow>;
        Update: Partial<
          Pick<OrderRow, 'status' | 'payment_status' | 'confirmed_at' | 'delivered_at'>
        >;
        Relationships: [];
      };
      order_items: {
        Row: OrderItemRow;
        Insert: Omit<OrderItemRow, 'id'> & { id?: string };
        Update: Partial<Pick<OrderItemRow, 'quantity'>>;
        Relationships: [];
      };
      wishlist_items: {
        Row: WishlistItemRow;
        Insert: Pick<WishlistItemRow, 'uid' | 'product_id'>;
        Update: Partial<WishlistItemRow>;
        Relationships: [];
      };
      product_reviews: {
        Row: ProductReviewRow;
        Insert: Pick<ProductReviewRow, 'product_id' | 'uid' | 'order_id' | 'rating'> &
          Partial<ProductReviewRow>;
        Update: Partial<Pick<ProductReviewRow, 'rating' | 'body'>>;
        Relationships: [];
      };
      payout_accounts: {
        Row: PayoutAccountRow;
        Insert: Pick<PayoutAccountRow, 'shop_id' | 'account_name' | 'account_ref'> &
          Partial<PayoutAccountRow>;
        Update: Partial<Omit<PayoutAccountRow, 'id' | 'shop_id' | 'created_at'>>;
        Relationships: [];
      };
      shop_ledger: {
        Row: ShopLedgerRow;
        Insert: Pick<ShopLedgerRow, 'shop_id' | 'kind' | 'amount'> & Partial<ShopLedgerRow>;
        Update: Partial<Pick<ShopLedgerRow, 'memo'>>;
        Relationships: [];
      };
      payouts: {
        Row: PayoutRow;
        Insert: Pick<PayoutRow, 'shop_id' | 'account_id' | 'amount'> & Partial<PayoutRow>;
        Update: Partial<Pick<PayoutRow, 'status' | 'reference' | 'decided_at'>>;
        Relationships: [];
      };
      ad_campaigns: {
        Row: AdCampaignRow;
        Insert: Pick<AdCampaignRow, 'name' | 'bid' | 'total_budget'> & Partial<AdCampaignRow>;
        Update: Partial<
          Pick<
            AdCampaignRow,
            | 'name'
            | 'pricing'
            | 'bid'
            | 'daily_budget'
            | 'total_budget'
            | 'starts_at'
            | 'ends_at'
            | 'target_cities'
            | 'target_topics'
            | 'target_language'
          >
        >;
        Relationships: [];
      };
      ad_creatives: {
        Row: AdCreativeRow;
        Insert: Pick<AdCreativeRow, 'campaign_id' | 'headline' | 'target_url'> &
          Partial<AdCreativeRow>;
        Update: Partial<
          Pick<
            AdCreativeRow,
            | 'placement'
            | 'headline'
            | 'body'
            | 'image_url'
            | 'thumb_url'
            | 'image_alt'
            | 'cta_label'
            | 'target_url'
            | 'layout'
            | 'accent_color'
            | 'badge_label'
            | 'platforms'
            | 'is_enabled'
          >
        >;
        Relationships: [];
      };
      ad_wallet_entries: {
        Row: AdWalletEntryRow;
        Insert: Pick<AdWalletEntryRow, 'owner_uid' | 'kind' | 'amount'> & Partial<AdWalletEntryRow>;
        Update: Partial<Pick<AdWalletEntryRow, 'memo'>>;
        Relationships: [];
      };
      ad_events: {
        Row: AdEventRow;
        Insert: Pick<AdEventRow, 'creative_id' | 'campaign_id' | 'kind' | 'placement' | 'bucket'> &
          Partial<AdEventRow>;
        Update: Partial<Pick<AdEventRow, 'cost'>>;
        Relationships: [];
      };
      ad_daily_stats: {
        Row: AdDailyStatRow;
        Insert: Pick<AdDailyStatRow, 'campaign_id' | 'creative_id' | 'day'> &
          Partial<AdDailyStatRow>;
        Update: Partial<Pick<AdDailyStatRow, 'impressions' | 'clicks' | 'spend'>>;
        Relationships: [];
      };
      role_permissions: {
        Row: RolePermissionRow;
        Insert: RolePermissionRow;
        Update: Partial<RolePermissionRow>;
        Relationships: [];
      };
      admin_settings: {
        Row: AdminSettingRow;
        Insert: Pick<AdminSettingRow, 'key'> & Partial<AdminSettingRow>;
        Update: Partial<Pick<AdminSettingRow, 'value' | 'label' | 'visibility'>>;
        Relationships: [];
      };
      moderation_actions: {
        Row: ModerationActionRow;
        Insert: Pick<ModerationActionRow, 'actor_uid' | 'subject_type' | 'subject_id' | 'action'> &
          Partial<ModerationActionRow>;
        Update: Partial<Pick<ModerationActionRow, 'reason'>>;
        Relationships: [];
      };
      report_snapshots: {
        Row: ReportSnapshotRow & { payload: Json };
        Insert: Pick<ReportSnapshotRow, 'kind' | 'title' | 'period_from' | 'period_to'> & {
          payload: Json;
        };
        Update: Partial<Pick<ReportSnapshotRow, 'title'>>;
        Relationships: [];
      };
      search_log: {
        Row: SearchLogRow;
        Insert: Pick<SearchLogRow, 'term'> & Partial<SearchLogRow>;
        Update: Partial<Pick<SearchLogRow, 'result_count'>>;
        Relationships: [];
      };
      playground_sketches: {
        Row: PlaygroundSketchRow;
        Insert: Pick<PlaygroundSketchRow, 'uid'> & Partial<PlaygroundSketchRow>;
        Update: Partial<Pick<PlaygroundSketchRow, 'title' | 'language' | 'code' | 'is_public'>>;
        Relationships: [];
      };
      groups: {
        Row: GroupRow;
        Insert: Pick<GroupRow, 'slug' | 'name' | 'owner_uid'> & Partial<GroupRow>;
        Update: Partial<
          Pick<
            GroupRow,
            | 'name'
            | 'description'
            | 'privacy'
            | 'avatar_url'
            | 'cover_url'
            | 'rules'
            | 'language'
            | 'is_archived'
          >
        >;
        Relationships: [];
      };
      group_members: {
        Row: GroupMemberRow;
        Insert: Pick<GroupMemberRow, 'group_id' | 'uid'> & { role?: DbGroupRole };
        Update: Partial<Pick<GroupMemberRow, 'role' | 'muted_until'>>;
        Relationships: [];
      };
      group_join_requests: {
        Row: GroupJoinRequestRow;
        Insert: Pick<GroupJoinRequestRow, 'group_id' | 'uid'> & { message?: string };
        Update: Partial<Pick<GroupJoinRequestRow, 'status' | 'message'>>;
        Relationships: [];
      };
      channels: {
        Row: ChannelRow;
        Insert: Pick<ChannelRow, 'group_id' | 'slug' | 'name'> & Partial<ChannelRow>;
        Update: Partial<Pick<ChannelRow, 'name' | 'topic' | 'position' | 'is_read_only'>>;
        Relationships: [];
      };
      pages: {
        Row: PageRow;
        Insert: Pick<PageRow, 'slug' | 'name' | 'owner_uid'> & Partial<PageRow>;
        Update: Partial<
          Pick<PageRow, 'name' | 'about' | 'category' | 'avatar_url' | 'cover_url' | 'website'>
        >;
        Relationships: [];
      };
      page_followers: {
        Row: PageFollowerRow;
        Insert: Pick<PageFollowerRow, 'page_id' | 'uid'>;
        Update: Partial<PageFollowerRow>;
        Relationships: [];
      };
      events: {
        Row: EventRow;
        Insert: Pick<EventRow, 'slug' | 'title' | 'starts_at' | 'ends_at' | 'host_uid'> &
          Partial<EventRow>;
        Update: Partial<Omit<EventRow, 'id' | 'created_at' | 'going_count'>>;
        Relationships: [];
      };
      event_rsvps: {
        Row: EventRsvpRow;
        Insert: Pick<EventRsvpRow, 'event_id' | 'uid'> & { status?: DbRsvpStatus };
        Update: Partial<Pick<EventRsvpRow, 'status'>>;
        Relationships: [];
      };
      conversations: {
        Row: ConversationRow;
        Insert: Pick<ConversationRow, 'kind'> & Partial<ConversationRow>;
        Update: Partial<Pick<ConversationRow, 'title' | 'avatar_url'>>;
        Relationships: [];
      };
      conversation_members: {
        Row: ConversationMemberRow;
        Insert: Pick<ConversationMemberRow, 'conversation_id' | 'uid'> & {
          role?: DbMemberRole;
        };
        Update: Partial<
          Pick<
            ConversationMemberRow,
            'last_read_at' | 'muted_until' | 'left_at' | 'is_pinned' | 'is_archived' | 'draft_body'
          >
        >;
        Relationships: [];
      };
      messages: {
        Row: MessageRow;
        Insert: Pick<MessageRow, 'conversation_id' | 'body'> & Partial<MessageRow>;
        Update: Partial<Pick<MessageRow, 'body' | 'edited_at' | 'deleted_at'>>;
        Relationships: [];
      };
      message_reactions: {
        Row: MessageReactionRow;
        Insert: Pick<MessageReactionRow, 'message_id' | 'uid'> & { reaction?: string };
        Update: Partial<Pick<MessageReactionRow, 'reaction'>>;
        Relationships: [];
      };
      message_receipts: {
        Row: MessageReceiptRow;
        Insert: Pick<MessageReceiptRow, 'message_id' | 'uid'> & { read_at?: string | null };
        Update: Partial<Pick<MessageReceiptRow, 'read_at'>>;
        Relationships: [];
      };
      message_pins: {
        Row: MessagePinRow;
        Insert: Pick<MessagePinRow, 'conversation_id' | 'message_id' | 'pinned_by'>;
        Update: Partial<MessagePinRow>;
        Relationships: [];
      };
      message_stars: {
        Row: MessageStarRow;
        Insert: Pick<MessageStarRow, 'uid' | 'message_id'>;
        Update: Partial<MessageStarRow>;
        Relationships: [];
      };
      notifications: {
        Row: NotificationRow;
        Insert: Pick<NotificationRow, 'uid' | 'kind'> & Partial<NotificationRow>;
        Update: Partial<Pick<NotificationRow, 'read_at'>>;
        Relationships: [];
      };
      post_reactions: {
        Row: PostReactionRow;
        Insert: Pick<PostReactionRow, 'post_id' | 'uid'> & { reaction?: DbReaction };
        Update: Partial<Pick<PostReactionRow, 'reaction'>>;
        Relationships: [];
      };
      comments: {
        Row: CommentRow;
        Insert: Pick<CommentRow, 'post_id' | 'author_uid' | 'body'> & {
          parent_id?: string | null;
          image_url?: string;
          image_thumb_url?: string;
          image_alt?: string;
          image_width?: number | null;
          image_height?: number | null;
        };
        Update: Partial<Pick<CommentRow, 'body' | 'status' | 'edited_at' | 'deleted_at'>>;
        Relationships: [];
      };
      comment_reactions: {
        Row: CommentReactionRow;
        Insert: Pick<CommentReactionRow, 'comment_id' | 'uid'> & { reaction?: DbReaction };
        Update: Partial<Pick<CommentReactionRow, 'reaction' | 'created_at'>>;
        Relationships: [];
      };
      bookmark_collections: {
        Row: BookmarkCollectionRow;
        Insert: Pick<BookmarkCollectionRow, 'uid' | 'name'> & { is_private?: boolean };
        Update: Partial<Pick<BookmarkCollectionRow, 'name' | 'is_private'>>;
        Relationships: [];
      };
      bookmarks: {
        Row: BookmarkRow;
        Insert: Pick<BookmarkRow, 'uid' | 'post_id'> & {
          collection_id?: string | null;
          note?: string;
        };
        Update: Partial<Pick<BookmarkRow, 'collection_id' | 'note'>>;
        Relationships: [];
      };
      post_shares: {
        Row: PostShareRow;
        Insert: Pick<PostShareRow, 'post_id' | 'channel'> & { uid?: string | null };
        Update: Partial<PostShareRow>;
        Relationships: [];
      };
      reports: {
        Row: ReportRow;
        Insert: Pick<ReportRow, 'reporter_uid' | 'subject_type' | 'subject_id' | 'reason'> & {
          details?: string;
        };
        Update: Partial<Pick<ReportRow, 'status' | 'handled_by' | 'handled_at'>>;
        Relationships: [];
      };
      saved_searches: {
        Row: {
          id: string;
          uid: string;
          query: string;
          scope: string;
          filters: Json;
          alert_enabled: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          uid: string;
          query: string;
          scope?: string;
          filters?: Json;
          alert_enabled?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          query?: string;
          scope?: string;
          filters?: Json;
          alert_enabled?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      mk_wishlist: {
        Row: {
          id: string;
          uid: string;
          product_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          uid: string;
          product_id: string;
          created_at?: string;
        };
        Update: never;
        Relationships: [];
      };
      mk_recently_viewed: {
        Row: {
          id: string;
          uid: string;
          product_id: string;
          viewed_at: string;
          view_count: number;
        };
        Insert: {
          id?: string;
          uid: string;
          product_id: string;
          viewed_at?: string;
          view_count?: number;
        };
        Update: {
          viewed_at?: string;
          view_count?: number;
        };
        Relationships: [];
      };
      achievement_badges: {
        Row: {
          slug: string;
          name: string;
          tagline: string;
          category: string;
          tier: string;
          glyph: string;
          gradient: string;
          criteria: string;
          description: string;
          how_to_earn: Json;
          trivia: Json;
          related: string[];
          requirement_key: string | null;
          requirement_value: number | null;
          requirement_tags: string[];
          holders_count: number;
          is_active: boolean;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          slug: string;
          name: string;
          tagline: string;
          category: string;
          tier: string;
          criteria: string;
          description: string;
          glyph?: string;
          gradient?: string;
          how_to_earn?: Json;
          trivia?: Json;
          related?: string[];
          requirement_key?: string | null;
          requirement_value?: number | null;
          requirement_tags?: string[];
          holders_count?: number;
          is_active?: boolean;
          sort_order?: number;
          created_at?: string;
        };
        Update: {
          slug?: string;
          name?: string;
          tagline?: string;
          category?: string;
          tier?: string;
          glyph?: string;
          gradient?: string;
          criteria?: string;
          description?: string;
          how_to_earn?: Json;
          trivia?: Json;
          related?: string[];
          requirement_key?: string | null;
          requirement_value?: number | null;
          requirement_tags?: string[];
          holders_count?: number;
          is_active?: boolean;
          sort_order?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      member_badges: {
        Row: {
          uid: string;
          badge_slug: string;
          awarded_at: string;
        };
        Insert: {
          uid: string;
          badge_slug: string;
          awarded_at?: string;
        };
        Update: {
          uid?: string;
          badge_slug?: string;
          awarded_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<never, never>;
    Functions: {
      mk_payment_instructions: { Args: never; Returns: Json };
      mk_my_application: { Args: never; Returns: Json };
      mk_submit_vendor_application: { Args: { p: Json }; Returns: Json };
      mk_vendor_dashboard: { Args: never; Returns: Json };
      mk_vendor_orders: { Args: { p_status?: string; p_limit?: number }; Returns: Json };
      mk_vendor_set_order_status: {
        Args: { p_order_id: string; p_next: string; p_reason?: string };
        Returns: Json;
      };
      mk_vendor_catalog: { Args: never; Returns: Json };
      mk_vendor_save_category: {
        Args: { p_id?: string | null; p_name: string; p_sort?: number };
        Returns: string;
      };
      mk_vendor_save_product: { Args: { p_id?: string | null; p: Json }; Returns: string };
      mk_vendor_update_profile: { Args: { p: Json }; Returns: Json };
      mk_vendor_buy_credits: {
        Args: { p_package_code: string; p_sender: string; p_holder: string; p_txn_id: string };
        Returns: Json;
      };
      mk_list_vendors: {
        Args: {
          p_type?: string | null;
          p_query?: string;
          p_lat?: number | null;
          p_lng?: number | null;
          p_limit?: number;
        };
        Returns: Json;
      };
      mk_admin_list_applications: { Args: { p_status?: string; p_limit?: number }; Returns: Json };
      mk_admin_decide_application: {
        Args: { p_application_id: string; p_decision: string; p_note?: string };
        Returns: Json;
      };
      mk_admin_list_credit_purchases: {
        Args: { p_status?: string; p_limit?: number };
        Returns: Json;
      };
      mk_admin_decide_credit_purchase: {
        Args: { p_purchase_id: string; p_decision: string; p_note?: string };
        Returns: Json;
      };
      mk_admin_set_setting: { Args: { p_key: string; p_value: string }; Returns: Json };
      mk_vendor_ref: { Args: { p_slug: string }; Returns: string | null };
      mk_vendor_page: { Args: { p_slug: string }; Returns: Json };
      mk_product_detail: { Args: { p_product_id: string }; Returns: Json };
      mk_cart_set: { Args: { p_product_id: string; p_qty: number }; Returns: number };
      mk_my_cart: { Args: never; Returns: Json };
      mk_place_order: {
        Args: {
          p_vendor_id: string;
          p_address: Json;
          p_items?: Json;
          p_address_id?: string | null;
        };
        Returns: Json;
      };
      mk_my_addresses: { Args: never; Returns: Json };
      mk_save_address: {
        Args: {
          p_id?: string | null;
          p_label: string;
          p_nickname?: string | null;
          p_recipient_name: string;
          p_phone: string;
          p_address_line: string;
          p_landmark?: string | null;
          p_place_label?: string | null;
          p_lat: number;
          p_lng: number;
          p_note?: string | null;
          p_is_default: boolean;
        };
        Returns: Json;
      };
      mk_delete_address: { Args: { p_id: string }; Returns: Json };
      mk_vendor_set_min_order: { Args: { p_taka: number }; Returns: Json };
      mk_my_orders: { Args: { p_limit?: number }; Returns: Json };
      mk_customer_cancel_order: { Args: { p_order_id: string; p_reason?: string }; Returns: Json };
      mk_submit_review: {
        Args: { p_order_id: string; p_rating: number; p_body?: string };
        Returns: Json;
      };
      mk_admin_set_package: {
        Args: { p_code: string; p_orders: number; p_price_poisha: number; p_is_active?: boolean };
        Returns: Json;
      };
      // Delivery areas and admin package list (0108).
      mk_admin_list_packages: { Args: never; Returns: Json };
      mk_vendor_delivery: { Args: never; Returns: Json };
      mk_vendor_set_delivery: {
        Args: {
          p_scope: string;
          p_radius_km: number;
          p_fee_taka: number;
          p_center_lat?: number | null;
          p_center_lng?: number | null;
          p_fee_mode?: string | null;
          p_per_km_taka?: number | null;
        };
        Returns: Json;
      };
      mk_vendor_set_schedule: {
        Args: {
          p_enabled: boolean;
          p_days: Json;
        };
        Returns: Json;
      };
      mk_vendor_reviews: {
        Args: { p_slug: string; p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      mk_vendor_details: { Args: { p_slug: string }; Returns: Json };
      push_public_config: { Args: never; Returns: Json };
      claim_username: { Args: { p_username: string }; Returns: ProfileRow };
      // Self-service account deletion (0119). Returns void; the client deletes
      // the Firebase user afterwards, so there is no payload to read.
      delete_my_account: { Args: never; Returns: undefined };
      // Web push (0060). The flush and the content endpoint are called from the
      // edge, where the client is a plain fetch, so they are not listed here.
      register_push_subscription: {
        Args: {
          p_endpoint: string;
          p_p256dh?: string;
          p_auth?: string;
          p_user_agent?: string;
          p_language?: string;
        };
        Returns: undefined;
      };
      unregister_push_subscription: { Args: { p_endpoint: string }; Returns: undefined };
      my_push_subscriptions: { Args: Record<string, never>; Returns: PushSubscriptionRow[] };
      my_push_devices: { Args: Record<string, never>; Returns: PushDeviceRow[] };
      forget_push_device: { Args: { p_endpoint: string }; Returns: undefined };
      register_fcm_token: {
        Args: {
          p_token: string;
          p_platform?: string;
          p_user_agent?: string;
          p_language?: string;
        };
        Returns: string;
      };
      forget_fcm_token: { Args: { p_token: string }; Returns: undefined };
      forget_fcm_device: { Args: { p_token_hash: string }; Returns: undefined };
      my_fcm_devices: { Args: Record<string, never>; Returns: FcmDeviceRow[] };
      /** 0073. Records an upload, validating the promise the host was given. */
      record_media_asset: {
        Args: {
          p_provider: string;
          p_kind: string;
          p_url: string;
          p_thumb_url?: string;
          p_delete_token?: string;
          p_width?: number | null;
          p_height?: number | null;
          p_bytes?: number;
          p_mime_type?: string;
          p_expires_at?: string | null;
          p_purpose?: DbMediaPurpose;
        };
        Returns: string;
      };
      /** 0132. One page of the member's own library, with where each picture lives. */
      my_gallery: {
        Args: {
          p_limit?: number;
          p_before?: string | null;
          p_before_id?: string | null;
          p_purpose?: string;
          p_query?: string;
        };
        Returns: {
          id: string;
          url: string;
          thumb_url: string;
          purpose: string;
          width: number | null;
          height: number | null;
          bytes: number;
          mime_type: string;
          created_at: string;
          expires_at: string | null;
          in_use: boolean;
          uses: number;
          surfaces: string[];
          alt_text: string;
        }[];
      };
      my_media_assets: {
        Args: { p_limit?: number };
        Returns: {
          id: string;
          url: string;
          thumb_url: string;
          kind: string;
          provider: string;
          bytes: number;
          created_at: string;
          expires_at: string | null;
          in_use: boolean;
        }[];
      };
      follow_suggestions: { Args: { p_limit?: number }; Returns: FollowSuggestionRow[] };
      profile_followers: {
        Args: { p_uid: string; p_limit?: number; p_offset?: number };
        Returns: SocialProfileItemRow[];
      };
      profile_following: {
        Args: { p_uid: string; p_limit?: number; p_offset?: number };
        Returns: SocialProfileItemRow[];
      };
      search_members_for_chat: {
        Args: { p_query?: string; p_limit?: number };
        Returns: ChatMemberCandidateRow[];
      };
      next_username_change: { Args: Record<string, never>; Returns: string | null };
      cast_poll_vote: { Args: { p_post_id: string; p_option_id: string }; Returns: undefined };
      save_post: {
        Args: {
          p_id?: string | null;
          p_post?: Json;
          p_slug?: string | null;
          p_tags?: string[];
          p_media?: Json;
          p_mentions?: string[];
          p_poll?: Json | null;
        };
        Returns: Json;
      };
      increment_post_view: { Args: { p_post_id: string }; Returns: undefined };
      record_post_view: { Args: { p_post_id: string; p_uid: string }; Returns: boolean };
      record_feed_impression: { Args: { p_post_id: string }; Returns: undefined };
      prune_feed_seen: { Args: { p_days: number }; Returns: number };
      feed_new_count: { Args: { p_since: string }; Returns: number };
      feed_candidates: {
        Args: { p_limit: number; p_before_at: string | null; p_before_id: string | null };
        Returns: FeedCandidateRow[];
      };
      channel_feed: {
        Args: { p_channel_id: string; p_limit: number; p_before: string | null };
        Returns: FeedCandidateRow[];
      };
      channel_post_block: {
        Args: { p_channel_id: string };
        Returns: string | null;
      };
      channel_post_block_many: {
        Args: { p_channel_ids: string[] };
        Returns: ChannelPostBlockRow[];
      };
      channel_post_counts: {
        Args: { p_group_id: string };
        Returns: ChannelPostCountRow[];
      };
      toggle_reaction: {
        Args: { p_post_id: string; p_reaction: DbReaction };
        Returns: ToggleReactionRow[];
      };
      toggle_comment_reaction: {
        Args: { p_comment_id: string };
        Returns: ToggleCommentReactionRow[];
      };
      set_post_reaction: {
        Args: { p_post_id: string; p_reaction: DbReaction };
        Returns: Json;
      };
      set_comment_reaction: {
        Args: { p_comment_id: string; p_reaction: DbReaction };
        Returns: Json;
      };
      post_reaction_summary: {
        Args: { p_post_id: string };
        Returns: ReactionSummary | null;
      };
      comment_reaction_summary: {
        Args: { p_comment_id: string };
        Returns: ReactionSummary | null;
      };
      save_article: {
        Args: {
          p_id?: string | null;
          p_slug?: string | null;
          p_data?: Json;
          p_tags?: string[] | null;
          p_scheduled_for?: string | null;
        };
        Returns: Json;
      };
      forem_article: { Args: { p_slug: string }; Returns: Json };
      forem_feed: {
        Args: {
          p_mode?: string;
          p_limit?: number;
          p_tag?: string | null;
          p_cursor_score?: number | null;
          p_cursor_at?: string | null;
          p_cursor_id?: string | null;
        };
        Returns: Json;
      };
      forem_comments: { Args: { p_post_id: string; p_limit?: number }; Returns: Json };
      toggle_reading_list: { Args: { p_post_id: string }; Returns: boolean };
      my_reading_list: { Args: { p_limit?: number }; Returns: Json };
      create_threaded_comment: {
        Args: { p_post_id: string; p_parent_id?: string | null; p_body?: string };
        Returns: Json;
      };
      toggle_tag_follow: {
        Args: { p_tag_slug: string };
        Returns: boolean;
      };
      mark_answer: { Args: { p_comment_id: string }; Returns: boolean };
      toggle_bookmark: {
        Args: { p_post_id: string; p_collection_id?: string | null };
        Returns: boolean;
      };
      record_share: { Args: { p_post_id: string; p_channel: string }; Returns: undefined };
      my_inbox: {
        Args: { p_limit?: number };
        Returns: {
          notification_id: string;
          kind: DbNotificationKind;
          actor_uid: string | null;
          actor_username: string | null;
          actor_name: string | null;
          actor_avatar: string | null;
          body: string;
          post_id: string | null;
          comment_id: string | null;
          conversation_id: string | null;
          target_url: string;
          read_at: string | null;
          last_at: string;
          created_at: string;
          occurrences: number;
          unread_count: number;
          is_unread: boolean;
        }[];
      };
      inbox_unread_count: { Args: Record<never, never>; Returns: number };
      mark_inbox_read: { Args: { p_ids?: string[] | null }; Returns: number };
      clear_inbox: { Args: { p_keep_days?: number }; Returns: number };
      mute_notification_kind: { Args: { p_kind: DbNotificationKind }; Returns: undefined };
      unread_notification_count: { Args: Record<never, never>; Returns: number };
      mark_notifications_read: { Args: { p_ids: string[] | null }; Returns: number };
      my_deleted_content: {
        Args: { p_limit?: number };
        Returns: {
          kind: string;
          id: string;
          post_id: string;
          title: string;
          preview: string;
          deleted_at: string;
          expires_at: string;
          restorable: boolean;
        }[];
      };
      enroll_in_course: { Args: { p_course_id: string }; Returns: string };
      complete_lesson: { Args: { p_lesson_id: string; p_seconds?: number }; Returns: number };
      grade_quiz_attempt: {
        Args: { p_quiz_id: string; p_answers: Record<string, string[]> };
        Returns: GradeResultRow[];
      };
      revoke_certificate: { Args: { p_code: string; p_reason?: string }; Returns: undefined };
      course_catalog: {
        Args: { p_limit: number; p_level?: DbCourseLevel | null; p_tag?: string | null };
        Returns: CourseCatalogRow[];
      };
      course_outline: { Args: { p_slug: string }; Returns: CourseOutlineRow[] };
      quiz_paper: { Args: { p_quiz_id: string }; Returns: QuizPaperRow[] };
      verify_certificate: { Args: { p_code: string }; Returns: CertificateVerificationRow[] };
      open_shop: {
        Args: { p_slug: string; p_name: string; p_tagline?: string; p_city?: string };
        Returns: string;
      };
      decide_shop: {
        Args: { p_shop_id: string; p_approve: boolean; p_reason?: string };
        Returns: undefined;
      };
      advance_order: {
        Args: { p_order_id: string; p_status: DbOrderStatus; p_note?: string };
        Returns: DbOrderStatus;
      };
      mark_order_paid: { Args: { p_order_id: string; p_reference?: string }; Returns: undefined };
      publish_product: {
        Args: { p_product_id: string; p_publish?: boolean };
        Returns: DbProductStatus;
      };
      restock_product: { Args: { p_product_id: string; p_delta: number }; Returns: number };
      request_payout: { Args: { p_account_id: string; p_amount: number }; Returns: string };
      decide_payout: {
        Args: { p_payout_id: string; p_approve: boolean; p_reference?: string };
        Returns: undefined;
      };
      shop_balance: { Args: { p_shop_id: string }; Returns: number };
      my_shop: { Args: Record<never, never>; Returns: MyShopRow[] };
      shop_orders: { Args: { p_limit?: number }; Returns: ShopOrderRow[] };
      shop_products: { Args: { p_limit?: number }; Returns: ShopProductRow[] };
      shop_ledger_entries: { Args: { p_limit?: number }; Returns: LedgerEntryRow[] };
      shop_payouts: { Args: { p_limit?: number }; Returns: ShopPayoutRow[] };
      serve_billboards: {
        Args: {
          p_path?: string;
          p_tags?: string[];
          p_placement?: string;
          p_limit?: number;
          p_viewer_token?: string;
          p_platform?: 'web' | 'android';
          p_at?: string;
          p_page_key?: string;
        };
        Returns: BillboardServedRow[];
      };
      record_billboard_event: {
        Args: {
          p_billboard_id: string;
          p_kind: 'impression' | 'click' | 'dismiss';
          p_viewer_token?: string;
          p_event_key?: string;
          p_dwell_ms?: number;
          p_viewable?: boolean;
          p_page_key?: string;
        };
        Returns: boolean;
      };
      admin_billboard_upsert: {
        Args: { p_id: string | null; p_data: Json };
        Returns: string;
      };
      admin_billboard_list: { Args: { p_limit?: number }; Returns: Json };
      admin_billboard_review: {
        Args: { p_id: string; p_approved: boolean; p_published: boolean };
        Returns: boolean;
      };
      admin_pin_post: {
        Args: { p_post_id: string; p_rank: number | null };
        Returns: undefined;
      };
      admin_billboard_delete: { Args: { p_id: string }; Returns: boolean };
      admin_billboard_metrics: { Args: Record<never, never>; Returns: Json };
      serve_ads: {
        Args: {
          p_placement: DbAdPlacement;
          p_limit?: number;
          p_platform?: DbAdPlatform;
          p_language?: string;
          p_topic?: string;
          p_city?: string;
          p_topics?: string[];
          p_viewer_token?: string;
          p_exclude_creatives?: string[];
          p_allow_fallback?: boolean;
          p_content_language?: string;
          p_slot_context?: string;
        };
        Returns: ServedAdRow[];
      };
      record_ad_event: {
        Args: {
          p_creative_id: string;
          p_kind: DbAdEventKind;
          p_viewer_token?: string;
          p_slot_placement?: DbAdPlacement;
          p_dwell_ms?: number;
          p_viewable?: boolean;
        };
        Returns: boolean;
      };
      ad_submit_feedback: {
        Args: { p_creative_id: string; p_reason?: string };
        Returns: boolean;
      };
      ad_delivery_diagnostics: {
        Args: { p_campaign_id: string };
        Returns: Json;
      };
      ad_update_campaign_settings: {
        Args: { p_campaign_id: string; p: Json };
        Returns: Json;
      };
      ad_estimate_reach: {
        Args: {
          p_placement?: string;
          p_auto_placements?: boolean;
          p_platforms?: string[];
          p_language?: string;
          p_cities?: string[];
          p_topics?: string[];
          p_pricing?: string;
          p_bid?: number;
          p_daily_budget?: number;
        };
        Returns: Json;
      };
      create_campaign: {
        Args: {
          p_name: string;
          p_pricing: DbAdPricing;
          p_bid: number;
          p_total_budget: number;
          p_daily_budget?: number;
          p_starts_at?: string;
          p_ends_at?: string | null;
          p_cities?: string[];
          p_topics?: string[];
          p_language?: string;
        };
        Returns: string;
      };
      add_creative: {
        Args: {
          p_campaign_id: string;
          p_placement: DbAdPlacement;
          p_headline: string;
          p_body: string;
          p_target_url: string;
          p_image_url?: string;
          p_cta_label?: string;
        };
        Returns: string;
      };
      submit_campaign: { Args: { p_campaign_id: string }; Returns: DbAdStatus };
      decide_campaign: {
        Args: { p_campaign_id: string; p_approve: boolean; p_note?: string };
        Returns: DbAdStatus;
      };
      edit_campaign_creative: {
        Args: { p_creative_id: string; p_headline: string; p_body: string; p_cta_label: string };
        Returns: string;
      };
      set_campaign_paused: {
        Args: { p_campaign_id: string; p_paused: boolean };
        Returns: DbAdStatus;
      };
      topup_ad_wallet: {
        Args: { p_owner_uid: string; p_amount: number; p_reference?: string };
        Returns: number;
      };
      ad_wallet_balance: { Args: Record<never, never>; Returns: number };
      ad_wallet_history: { Args: { p_limit?: number }; Returns: AdWalletHistoryRow[] };
      my_campaigns: { Args: { p_limit?: number }; Returns: MyCampaignRow[] };
      ad_payment_instructions: { Args: Record<never, never>; Returns: Json };
      ad_create_campaign: { Args: { p: Json }; Returns: Json };
      ad_submit_payment: {
        Args: { p_campaign_id: string; p_sender: string; p_account: string; p_txn: string };
        Returns: Json;
      };
      ad_my_payment_requests: { Args: { p_limit?: number }; Returns: Json };
      ad_owner_submit_campaign: { Args: { p_campaign_id: string }; Returns: Json };
      ad_admin_list_payment_requests: {
        Args: { p_status?: string; p_limit?: number };
        Returns: Json;
      };
      ad_admin_decide_payment_request: {
        Args: { p_request_id: string; p_decision: string; p_note?: string };
        Returns: Json;
      };
      campaign_creatives: { Args: { p_campaign_id: string }; Returns: CampaignCreativeRow[] };
      campaign_daily: {
        Args: { p_campaign_id: string; p_days?: number };
        Returns: CampaignDayRow[];
      };
      plugin_registry: { Args: Record<never, never>; Returns: PluginRow[] };
      set_plugin_enabled: { Args: { p_key: string; p_enabled: boolean }; Returns: boolean };
      set_plugin_rollout: {
        Args: { p_key: string; p_percent: number; p_audience?: string | null };
        Returns: number;
      };
      set_user_role: { Args: { p_uid: string; p_role: DbRole }; Returns: DbRole };
      /** Migration 0055: what the database decided about the caller. */
      my_role: {
        Args: Record<never, never>;
        Returns: { role: DbRole; staff: boolean; bootstrap: boolean }[];
      };
      claim_bootstrap_role: { Args: Record<never, never>; Returns: DbRole };
      set_account_status: {
        Args: { p_uid: string; p_status: DbAccountStatus; p_reason?: string };
        Returns: DbAccountStatus;
      };
      moderation_queue: {
        Args: { p_status?: string; p_limit?: number };
        Returns: ModerationQueueRow[];
      };
      claim_report: { Args: { p_report_id: string }; Returns: string };
      resolve_report: {
        Args: { p_report_id: string; p_action: string; p_reason?: string };
        Returns: DbReportStatus;
      };
      my_moderation_history: {
        Args: { p_limit?: number };
        Returns: MyModerationHistoryRow[];
      };
      my_moderation_case: {
        Args: { p_report_id: string; p_utc_date: string };
        Returns: MyModerationHistoryRow[];
      };
      admin_overview: { Args: Record<never, never>; Returns: AdminOverviewRow[] };
      admin_pending_shops: {
        Args: { p_limit?: number };
        Returns: {
          id: string;
          slug: string;
          name: string;
          tagline: string;
          city: string;
          owner_uid: string;
          owner_name: string;
          created_at: string;
        }[];
      };
      admin_pending_campaigns: {
        Args: { p_limit?: number };
        Returns: {
          id: string;
          name: string;
          pricing: DbAdPricing;
          bid: number;
          total_budget: number;
          daily_budget: number;
          owner_uid: string;
          owner_name: string;
          creative_count: number;
          created_at: string;
        }[];
      };
      admin_people: { Args: { p_search?: string; p_limit?: number }; Returns: AdminPersonRow[] };
      admin_audit: { Args: { p_limit?: number }; Returns: AuditEntryRow[] };
      my_permissions: { Args: Record<never, never>; Returns: string[] };
      admin_person_ip_addresses: {
        Args: { p_uid: string };
        Returns: {
          ip_address: string;
          first_seen_at: string;
          last_seen_at: string;
          visits: number;
          is_banned: boolean;
          ip_ban_reason: string | null;
        }[];
      };
      permanently_ban_ip: { Args: { p_ip: string; p_reason: string }; Returns: undefined };
      revoke_permanent_ip_ban: { Args: { p_ip: string; p_reason: string }; Returns: undefined };
      permanently_ban_account: { Args: { p_uid: string; p_reason: string }; Returns: undefined };
      my_security_access: {
        Args: Record<never, never>;
        Returns: { allowed: boolean; reason: string | null; legal_notice: string | null }[];
      };
      edge_check_ip: {
        Args: { p_ip: string; p_timestamp: number; p_signature: string };
        Returns: { banned: boolean; reason: string | null; legal_notice: string | null }[];
      };
      set_admin_setting: { Args: { p_key: string; p_value: unknown }; Returns: unknown };
      analytics_growth: { Args: { p_days?: number }; Returns: GrowthRow[] };
      analytics_revenue: { Args: { p_days?: number }; Returns: RevenueRow[] };
      analytics_moderation: { Args: { p_days?: number }; Returns: ModerationStatRow[] };
      analytics_retention: { Args: { p_weeks?: number }; Returns: RetentionRow[] };
      analytics_top_content: {
        Args: { p_days?: number; p_limit?: number };
        Returns: TopContentRow[];
      };
      create_report_snapshot: {
        Args: { p_kind: DbReportKind; p_title: string; p_days?: number };
        Returns: string;
      };
      report_snapshots_list: { Args: { p_limit?: number }; Returns: ReportSnapshotRow[] };
      report_snapshot: { Args: { p_id: string }; Returns: Json };
      add_to_cart: { Args: { p_product_id: string; p_quantity?: number }; Returns: number };
      set_cart_quantity: {
        Args: { p_product_id: string; p_quantity: number };
        Returns: undefined;
      };
      clear_cart: { Args: Record<never, never>; Returns: undefined };
      my_cart: { Args: Record<never, never>; Returns: CartLineRow[] };
      place_order: {
        Args: { p_address_id: string; p_payment_method?: DbPaymentMethod; p_note?: string };
        Returns: PlacedOrderRow[];
      };
      cancel_order: { Args: { p_order_id: string; p_reason?: string }; Returns: undefined };
      submit_review: {
        Args: { p_product_id: string; p_rating: number; p_body?: string };
        Returns: string;
      };
      toggle_wishlist: { Args: { p_product_id: string }; Returns: boolean };
      my_orders: { Args: { p_limit?: number }; Returns: MyOrderRow[] };
      product_catalog: {
        Args: {
          p_limit?: number;
          p_category?: string | null;
          p_search?: string | null;
          p_sort?: string;
        };
        Returns: CatalogProductRow[];
      };
      /**
       * The widened search (migration 0209): nine columns, the ninth being the
       * verification expiry a person row carries for itself and a post row for
       * its author. This is the one the client calls.
       */
      global_search_v2: {
        Args: { p_query: string; p_kinds?: string[] | null; p_limit?: number };
        Returns: SearchResultRow[];
      };
      /**
       * The eight-column search 0017 defined and 0050 refined, now a projection
       * of `global_search_v2`. Typed without the badge column because it does
       * not return one: a caller that reached for the old name would otherwise
       * be promised a field that is never there.
       */
      global_search: {
        Args: { p_query: string; p_kinds?: string[] | null; p_limit?: number };
        Returns: Omit<SearchResultRow, 'verified_until'>[];
      };
      search_suggestions: {
        Args: { p_prefix: string; p_limit?: number };
        Returns: SearchSuggestionRow[];
      };
      search_suggestions_rich: {
        Args: { p_prefix: string; p_limit?: number };
        Returns: RichSearchSuggestionRow[];
      };
      trending_searches: { Args: { p_limit?: number }; Returns: TrendingSearchRow[] };
      log_search: { Args: { p_term: string; p_results: number }; Returns: undefined };
      apply_to_job: {
        Args: {
          p_job_id: string;
          p_cover_letter: string;
          p_resume_url?: string;
          p_applicant_name?: string;
          p_phone?: string;
          p_email?: string;
          p_location?: string;
          p_years_experience?: number | null;
          p_education?: string;
          p_expected_salary_poisha?: number | null;
          p_portfolio_url?: string;
          p_linkedin_url?: string;
          p_notice_period?: string;
          p_skills?: string[];
          p_certification_image_urls?: string[];
        };
        Returns: string;
      };
      withdraw_application: { Args: { p_application_id: string }; Returns: undefined };
      decide_application: {
        Args: { p_application_id: string; p_status: DbApplicationStatus; p_reason?: string };
        Returns: undefined;
      };
      submit_proposal: {
        Args: {
          p_gig_id: string;
          p_pitch: string;
          p_bid_amount: number;
          p_delivery_days: number;
        };
        Returns: string;
      };
      toggle_project_star: { Args: { p_project_id: string }; Returns: boolean };
      job_board: {
        Args: { p_limit: number; p_work_mode?: DbWorkMode | null; p_skill?: string | null };
        Returns: JobBoardRow[];
      };
      job_detail: { Args: { p_slug: string }; Returns: JobDetailRow[] };
      update_gig: {
        Args: {
          p_gig_id: string;
          p_title: string;
          p_description: string;
          p_budget_min?: number | null;
          p_budget_max?: number | null;
          p_is_hourly?: boolean | null;
          p_duration_days?: number | null;
          p_skills?: string[] | null;
          p_cover_url?: string | null;
          p_slug?: string | null;
        };
        Returns: string;
      };
      close_gig: { Args: { p_gig_id: string }; Returns: undefined };
      delete_gig: { Args: { p_gig_id: string; p_confirm_bids?: boolean }; Returns: undefined };
      update_job: {
        Args: {
          p_job_id: string;
          p_title: string;
          p_company: string;
          p_description: string;
          p_job_type?: DbJobType | null;
          p_work_mode?: DbWorkMode | null;
          p_level?: DbExperienceLevel | null;
          p_city?: string | null;
          p_salary_min?: number | null;
          p_salary_max?: number | null;
          p_salary_period?: string | null;
          p_skills?: string[] | null;
          p_apply_url?: string | null;
          p_expires_at?: string | null;
          p_cover_url?: string | null;
          p_slug?: string | null;
        };
        Returns: string;
      };
      close_job: { Args: { p_job_id: string }; Returns: undefined };
      delete_job: {
        Args: { p_job_id: string; p_confirm_applications?: boolean };
        Returns: undefined;
      };
      update_group: {
        Args: {
          p_group_id: string;
          p_name: string;
          p_description: string;
          p_rules?: string | null;
          p_privacy?: DbGroupPrivacy | null;
          p_language?: string | null;
          p_avatar_url?: string | null;
          p_cover_url?: string | null;
        };
        Returns: undefined;
      };
      delete_group: { Args: { p_group_id: string }; Returns: undefined };
      update_event: {
        Args: {
          p_event_id: string;
          p_title: string;
          p_description: string;
          p_starts_at: string;
          p_ends_at: string;
          p_mode?: DbEventMode | null;
          p_venue?: string | null;
          p_city?: string | null;
          p_join_url?: string | null;
          p_cover_url?: string | null;
          p_timezone?: string | null;
          p_capacity?: number | null;
          p_slug?: string | null;
        };
        Returns: string;
      };
      cancel_event: { Args: { p_event_id: string }; Returns: undefined };
      delete_event: { Args: { p_event_id: string }; Returns: undefined };
      increment_job_view: { Args: { p_job_id: string }; Returns: undefined };
      create_group: {
        Args: {
          p_slug: string;
          p_name: string;
          p_description?: string;
          p_privacy?: DbGroupPrivacy;
          p_language?: string;
        };
        Returns: string;
      };
      join_group: { Args: { p_group_id: string; p_message?: string }; Returns: DbJoinStatus };
      decide_join_request: {
        Args: { p_group_id: string; p_uid: string; p_approve: boolean };
        Returns: undefined;
      };
      leave_group: { Args: { p_group_id: string }; Returns: undefined };
      set_group_role: {
        Args: { p_group_id: string; p_uid: string; p_role: DbGroupRole };
        Returns: undefined;
      };
      create_channel: {
        Args: {
          p_group_id: string;
          p_slug: string;
          p_name: string;
          p_topic?: string;
        };
        Returns: string;
      };
      update_channel: {
        Args: {
          p_channel_id: string;
          p_name?: string | null;
          p_topic?: string | null;
          p_position?: number | null;
        };
        Returns: undefined;
      };
      close_channel: { Args: { p_channel_id: string }; Returns: undefined };
      open_channel: { Args: { p_channel_id: string }; Returns: undefined };
      rsvp_event: { Args: { p_event_id: string; p_status: DbRsvpStatus }; Returns: number };
      toggle_page_follow: { Args: { p_page_id: string }; Returns: boolean };
      group_directory: { Args: { p_limit: number }; Returns: GroupDirectoryRow[] };
      event_calendar: { Args: { p_limit: number }; Returns: EventCalendarRow[] };
      event_detail: { Args: { p_slug: string }; Returns: EventDetailRow[] };
      open_direct_conversation: { Args: { p_other_uid: string }; Returns: string };
      create_group_conversation: {
        Args: { p_title: string; p_members: string[] };
        Returns: string;
      };
      send_message: {
        Args: {
          p_conversation_id: string;
          p_body: string;
          p_kind?: DbMessageKind;
          p_media_url?: string;
          p_media_name?: string;
          p_code_language?: string;
          p_reply_to?: string | null;
        };
        Returns: MessageRow;
      };
      send_message_once: {
        Args: {
          p_conversation_id: string;
          p_client_id: string;
          p_body: string;
          p_kind?: DbMessageKind;
          p_media_url?: string;
          p_media_name?: string;
          p_code_language?: string;
          p_reply_to?: string | null;
        };
        Returns: MessageRow;
      };
      mark_conversation_read: { Args: { p_conversation_id: string }; Returns: undefined };
      leave_conversation: { Args: { p_conversation_id: string }; Returns: undefined };
      conversation_inbox: { Args: { p_limit: number }; Returns: ConversationInboxRow[] };
      unread_message_count: { Args: Record<never, never>; Returns: number };
      toggle_message_reaction: {
        Args: { p_message_id: string; p_reaction: string };
        Returns: ToggleMessageReactionRow[];
      };
      mark_message_read: { Args: { p_message_id: string }; Returns: undefined };
      toggle_message_pin: { Args: { p_message_id: string }; Returns: boolean };
      toggle_message_star: { Args: { p_message_id: string }; Returns: boolean };
      saved_messages: { Args: { p_limit?: number }; Returns: SavedMessageRow[] };
      search_messages: {
        Args: { p_query: string; p_conversation_id?: string | null; p_limit?: number };
        Returns: MessageSearchRow[];
      };
      conversation_pins: { Args: { p_conversation_id: string }; Returns: ConversationPinRow[] };
      conversation_state: {
        Args: { p_conversation_id: string };
        Returns: ConversationStateRow[];
      };
      conversation_messages: {
        Args: { p_conversation_id: string; p_before?: string | null; p_limit?: number };
        Returns: ConversationMessageRow[];
      };
      conversation_messages_page: {
        Args: {
          p_conversation_id: string;
          p_before?: string | null;
          p_before_id?: string | null;
          p_limit?: number;
        };
        Returns: ConversationMessageRow[];
      };
      post_interaction_state: {
        Args: { p_post_ids: string[] };
        Returns: InteractionStateRow[];
      };
      /** Every proposal on a gig, with the freelancer's public card (0112). */
      gig_proposal_queue: {
        Args: { p_gig_id: string; p_limit?: number };
        Returns: GigProposalRow[];
      };
      gig_proposal_count: {
        Args: { p_gig_id: string };
        Returns: number;
      };
      decide_gig_proposal: {
        Args: { p_proposal_id: string; p_status: DbApplicationStatus };
        Returns: undefined;
      };
      /** Every application on a job, with the applicant's public card (0113). */
      job_application_queue: {
        Args: { p_job_id: string; p_limit?: number };
        Returns: JobApplicationRow[];
      };
      /** The signed-in applicant's contact-free status tracker (0126). */
      my_job_applications: {
        Args: { p_limit?: number };
        Returns: MyJobApplicationRow[];
      };
      // Advertising credits: 1 credit = 1 taka, minimum 500, paid by bKash (0115).
      request_ad_credits: {
        Args: { p_credits: number; p_sender_number: string; p_txn_id: string };
        Returns: Json;
      };
      my_ad_credit_requests: {
        Args: { p_limit?: number };
        Returns: Json;
      };
      ad_credit_queue: {
        Args: { p_status?: string; p_limit?: number };
        Returns: Json;
      };
      decide_ad_credit_request: {
        Args: { p_purchase_id: string; p_decision: string; p_note?: string };
        Returns: Json;
      };
      clear_my_push_devices: {
        Args: Record<string, never>;
        Returns: Json;
      };
      toggle_saved_opportunity: {
        Args: { p_kind: string; p_target_id: string; p_note?: string };
        Returns: boolean;
      };
      my_saved_opportunities: {
        Args: { p_kind?: string | null; p_limit?: number };
        Returns: Array<{
          id: string;
          kind: string;
          target_id: string;
          note: string;
          created_at: string;
        }>;
      };
      verify_code: {
        Args: { p_code: string };
        Returns: Array<{
          code: string;
          kind: string;
          valid: boolean;
          state: string;
          reason: string | null;
          subject: string | null;
          detail: string | null;
          issuer: string | null;
          issued_on: string | null;
          expires_on: string | null;
          verifications: number;
        }>;
      };
      verify_performance_report: {
        Args: { p_id: string };
        Returns: Array<{
          receipt_id: string;
          app: string;
          days: number;
          title: string;
          sections: string[];
          generated_at: string;
          sha256: string;
        }>;
      };
      notice_feed: {
        Args: { p_limit?: number };
        Returns: Array<{
          id: string;
          code: string;
          title: string;
          summary: string;
          body: string;
          category: string;
          audience: string;
          priority: string;
          pinned: boolean;
          requires_ack: boolean;
          publish_at: string | null;
          expires_at: string | null;
          acknowledged: boolean;
        }>;
      };
      acknowledge_notice: {
        Args: { p_id: string };
        Returns: undefined;
      };
      my_quiet_hours: {
        Args: Record<string, never>;
        Returns: Array<{
          quiet_hours_enabled: boolean;
          quiet_hours_start: string;
          quiet_hours_end: string;
          quiet_hours_tz: string;
          bypass_order_alarm: boolean;
          bypass_security: boolean;
          notification_digest_mode: string;
        }>;
      };
      update_quiet_hours: {
        Args: {
          p_enabled?: boolean | null;
          p_start?: string | null;
          p_end?: string | null;
          p_tz?: string | null;
          p_bypass_order_alarm?: boolean | null;
          p_bypass_security?: boolean | null;
          p_digest_mode?: string | null;
        };
        Returns: Array<{
          quiet_hours_enabled: boolean;
          quiet_hours_start: string;
          quiet_hours_end: string;
          quiet_hours_tz: string;
          bypass_order_alarm: boolean;
          bypass_security: boolean;
          notification_digest_mode: string;
        }>;
      };
      my_smart_notification_preferences: {
        Args: Record<string, never>;
        Returns: Array<{
          enabled: boolean;
          daily_target: number;
          fallback_enabled: boolean;
        }>;
      };
      update_smart_notification_preferences: {
        Args: {
          p_enabled?: boolean | null;
          p_daily_target?: number | null;
          p_fallback_enabled?: boolean | null;
        };
        Returns: Array<{
          enabled: boolean;
          daily_target: number;
          fallback_enabled: boolean;
        }>;
      };
      get_recommended_posts: {
        Args: { p_uid: string; p_limit?: number | null };
        Returns: Array<{
          post_id: string;
          slug: string;
          title: string;
          excerpt: string;
          author_uid: string;
          author_name: string;
          tags: string[];
          score: number;
          reason: string;
        }>;
      };
      get_suggested_tags: {
        Args: { p_uid: string; p_limit?: number | null };
        Returns: Array<{
          tag_slug: string;
          reason: string;
          score: number;
        }>;
      };
      get_suggested_developers: {
        Args: { p_uid: string; p_limit?: number | null };
        Returns: Array<{
          uid: string;
          username: string;
          display_name: string;
          avatar_url: string;
          location: string;
          skills: string[];
          reason: string;
          score: number;
        }>;
      };
      get_suggested_opportunities: {
        Args: { p_uid: string; p_limit?: number | null };
        Returns: Array<{
          opportunity_id: string;
          opportunity_type: string;
          title: string;
          company: string;
          location: string;
          skills: string[];
          level: string;
          reason: string;
          score: number;
        }>;
      };
      get_personalized_suggestions: {
        Args: { p_uid: string; p_limit?: number | null };
        Returns: Json;
      };
      notify_suggestion_posts: {
        Args: { p_uid: string; p_limit?: number | null };
        Returns: number;
      };
      notify_suggestion_tags: {
        Args: { p_uid: string; p_limit?: number | null };
        Returns: number;
      };
      notify_suggestion_developers: {
        Args: { p_uid: string; p_limit?: number | null };
        Returns: number;
      };
      notify_suggestion_opportunities: {
        Args: { p_uid: string; p_limit?: number | null };
        Returns: number;
      };
      my_member_insights: {
        Args: { p_timezone?: string | null };
        Returns: Json;
      };
      sync_member_timezone: {
        Args: { p_timezone: string };
        Returns: undefined;
      };
      update_member_reminder_preferences: {
        Args: {
          p_streak_reminders_enabled?: boolean | null;
          p_reminder_time?: string | null;
          p_mini_ai_enabled?: boolean | null;
        };
        Returns: undefined;
      };
      record_vitals_batch: {
        Args: { p_vitals?: Json; p_errors?: Json };
        Returns: number;
      };
      // The paid verification badge (0208). Every one is SECURITY DEFINER and
      // answers jsonb, so the shapes those objects take are described in
      // src/lib/badge/badge-types.ts rather than repeated here.
      badge_list_plans: { Args: never; Returns: Json };
      badge_instructions: { Args: never; Returns: Json };
      badge_submit_application: { Args: { p: Json }; Returns: Json };
      badge_my_applications: { Args: { p_limit?: number }; Returns: Json };
      badge_my_status: { Args: never; Returns: Json };
      badge_my_analytics: { Args: never; Returns: Json };
      badge_admin_list_applications: {
        Args: { p_status?: string; p_limit?: number };
        Returns: Json;
      };
      badge_admin_decide_application: {
        Args: { p_application_id: string; p_decision: string; p_note?: string };
        Returns: Json;
      };
      badge_admin_stats: { Args: never; Returns: Json };
      sync_my_badges: { Args: never; Returns: number };
      update_my_timezone: { Args: { p_tz: string }; Returns: string };
      list_ai_tips: {
        Args: {
          p_tag?: string;
          p_difficulty?: string;
          p_search?: string;
          p_page?: number;
          p_page_size?: number;
        };
        Returns: {
          id: string;
          slug: string;
          title: string;
          summary: string;
          category_tags: string[];
          difficulty: string;
          published_at: string | null;
          total_count: number;
        }[];
      };
      get_ai_tip: {
        Args: { p_slug: string };
        Returns: {
          id: string;
          slug: string;
          title: string;
          summary: string;
          markdown_body: string;
          category_tags: string[];
          difficulty: string;
          published_at: string | null;
          updated_at: string;
          created_at: string;
        }[];
      };
      ai_tip_tags: { Args: never; Returns: { tag: string; tips_count: number }[] };
      leaderboard: {
        Args: { p_sort?: string; p_window?: string; p_limit?: number };
        Returns: {
          rank: number;
          uid: string;
          username: string | null;
          display_name: string;
          avatar_url: string;
          reputation: number;
          badge_count: number;
          posts_count: number;
          comments_count: number;
          followers_count: number;
        }[];
      };
    };
    Enums: {
      bsdc_role: DbRole;
      bsdc_account_status: DbAccountStatus;
      bsdc_media_kind: DbMediaKind;
      bsdc_media_provider: DbMediaProvider;
      bsdc_report_status: DbReportStatus;
      bsdc_post_kind: DbPostKind;
      bsdc_post_status: DbPostStatus;
      bsdc_visibility: DbVisibility;
      bsdc_reaction: DbReaction;
      bsdc_notification_kind: DbNotificationKind;
      bsdc_conversation_kind: DbConversationKind;
      bsdc_message_kind: DbMessageKind;
      bsdc_member_role: DbMemberRole;
      bsdc_group_privacy: DbGroupPrivacy;
      bsdc_group_role: DbGroupRole;
      bsdc_join_status: DbJoinStatus;
      bsdc_rsvp_status: DbRsvpStatus;
      bsdc_event_mode: DbEventMode;
      bsdc_job_type: DbJobType;
      bsdc_work_mode: DbWorkMode;
      bsdc_listing_status: DbListingStatus;
      bsdc_application_status: DbApplicationStatus;
      bsdc_report_kind: DbReportKind;
      bsdc_ad_event_kind: DbAdEventKind;
      bsdc_ad_placement: DbAdPlacement;
      bsdc_ad_pricing: DbAdPricing;
      bsdc_ad_status: DbAdStatus;
      bsdc_ad_wallet_kind: DbAdWalletKind;
      bsdc_ledger_kind: DbLedgerKind;
      bsdc_payout_status: DbPayoutStatus;
      bsdc_shop_status: DbShopStatus;
      bsdc_product_status: DbProductStatus;
      bsdc_order_status: DbOrderStatus;
      bsdc_payment_method: DbPaymentMethod;
      bsdc_payment_status: DbPaymentStatus;
      bsdc_course_level: DbCourseLevel;
      bsdc_course_status: DbCourseStatus;
      bsdc_lesson_kind: DbLessonKind;
      bsdc_enrollment_status: DbEnrollmentStatus;
      bsdc_question_kind: DbQuestionKind;
      bsdc_experience_level: DbExperienceLevel;
    };
    CompositeTypes: Record<never, never>;
  };
};
