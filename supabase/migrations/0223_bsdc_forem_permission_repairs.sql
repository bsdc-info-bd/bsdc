-- 0223 — Complete the Forem permission and privilege repair.
--
-- 0219 introduced three role permissions and five administrative RPCs. This
-- forward migration finishes their catalog metadata and service-role grants so
-- both a fresh replay and an upgrade of an already-applied 0219 converge to the
-- same catalogue and privilege state. It does not alter role_permissions or
-- administrative RPC bodies.

set search_path = public, bsdc, extensions, pg_temp;

insert into public.permission_catalogue
  (permission, label, subject_kind, is_destructive, console, grant_rank)
values
  ('moderation.spam', 'Moderate spam reports', 'platform', false, 'moderator-site', 50),
  ('tags.manage', 'Manage tag aliases', 'setting', false, 'admin-site', 50),
  ('community.trusted', 'Grant trusted-member status', 'person', true, 'admin-site', 60)
on conflict (permission) do nothing;

create or replace function bsdc_permission_copy()
returns table (
  permission     text,
  label_bn       text,
  why_bn         text,
  why_en         text
)
language sql
immutable
as $$
  values
    ('ads.manage',        'বিজ্ঞাপন পরিচালনা',        'বিজ্ঞাপন তৈরি, সম্পাদনা ও বন্ধ করা যায়', 'Create, edit and pause advertising'),
    ('ads.review',        'বিজ্ঞাপন পর্যালোচনা',      'অন্যের বিজ্ঞাপন অনুমোদন বা প্রত্যাখ্যান করা যায়', 'Approve or refuse somebody else''s advertising'),
    ('advertising.review','বিজ্ঞাপন নীতি পর্যালোচনা',  'বিজ্ঞাপন নীতি প্রয়োগ করা যায়', 'Enforce the advertising policy'),
    ('audit.read',        'নিরীক্ষা পড়া',             'সবার কার্যক্রমের ইতিহাস পড়া যায়', 'Read every account''s activity history'),
    ('badge.review',      'ব্যাজ পর্যালোচনা',            'যাচাইকৃত ব্যাজের আবেদন অনুমোদন বা প্রত্যাখ্যান করা যায়', 'Approve or refuse a verified badge application'),
    ('brand.manage',      'ব্র্যান্ড পরিচালনা',        'সাইটের চেহারা ও লোগো বদলানো যায়', 'Change the site''s appearance and logo'),
    ('brand.publish',     'ব্র্যান্ড প্রকাশ',          'সাইটের চেহারা সব দর্শকের জন্য বদলে দেওয়া যায়', 'Put a theme in front of every visitor'),
    ('certificates.issue','সনদ ইস্যু',                 'সনদ তৈরি ও বাতিল করা যায়', 'Issue and revoke certificates'),
    ('content.hide',      'কনটেন্ট লুকানো',           'পোস্ট সবার চোখ থেকে সরানো যায়', 'Remove a post from public view'),
    ('corporate.chat',    'কর্পোরেট চ্যাট',            'কর্মীদের সঙ্গে অভ্যন্তরীণ বার্তা', 'Internal messages with staff'),
    ('marketplace.review','মার্কেটপ্লেস পর্যালোচনা',   'দোকান ও ক্রয় অনুমোদন করা যায়', 'Approve shops and credit purchases'),
    ('marketplace.settings','মার্কেটপ্লেস সেটিংস',    'দোকানের নিয়ম ও দাম বদলানো যায়', 'Change marketplace rules and prices'),
    ('moderation.read',   'মডারেশন পড়া',              'রিপোর্ট ও অভিযোগ দেখা যায়', 'See reports and complaints'),
    ('moderation.resolve','মডারেশন নিষ্পত্তি',        'রিপোর্ট নিষ্পত্তি বা খারিজ করা যায়', 'Resolve or dismiss reports'),
    ('notices.publish',   'নোটিশ প্রকাশ',             'সবার কাছে নোটিশ প্রকাশ করা যায়', 'Publish notices to everybody'),
    ('owner.transfer',    'মালিকানা হস্তান্তর',       'প্ল্যাটফর্মের মালিকানা অন্যকে দেওয়া যায়', 'Hand the platform to another account'),
    ('people.read',       'মানুষ পড়া',                'সদস্যদের প্রোফাইল ও সেশন দেখা যায়', 'See member profiles and sessions'),
    ('people.role',       'ভূমিকা পরিবর্তন',          'কেউ কে কী করতে পারবে তা বদলানো যায়', 'Change what somebody is allowed to do'),
    ('people.suspend',    'অ্যাকাউন্ট স্থগিত',        'কাউকে সাইট থেকে সাময়িকভাবে বন্ধ করা যায়', 'Shut an account out of the site'),
    ('people.permanent_ban', 'স্থায়ী অ্যাকাউন্ট নিষেধাজ্ঞা', 'একটি অ্যাকাউন্ট ও তার যাচাইকৃত ইমেইল স্থায়ীভাবে বন্ধ করা যায়', 'Permanently restrict an account and its verified email'),
    ('performance.manage','কর্মক্ষমতা ব্যবস্থাপনা',   'গতির বাজেট ঠিক করা ও পিছিয়ে পড়া স্বীকার করা যায়', 'Set speed budgets and acknowledge a regression'),
    ('performance.read',  'কর্মক্ষমতা পড়া',           'সাইটের গতি ও ত্রুটি দেখা যায়', 'See site speed and errors'),
    ('plugins.read',      'প্লাগইন পড়া',              'কোন প্লাগইন চালু আছে তা দেখা যায়', 'See which plugins are running'),
    ('plugins.write',     'প্লাগইন পরিবর্তন',         'সাইটে কোড চালু বা বন্ধ করা যায়', 'Turn code on or off in the running site'),
    ('seo.manage',        'এসইও পরিচালনা',            'সার্চ ইঞ্জিনের জন্য শিরোনাম ও বর্ণনা বদলানো যায়', 'Change titles and descriptions search engines read'),
    ('settings.read',     'সেটিংস পড়া',              'সাইটের কনফিগারেশন দেখা যায়', 'See the site''s configuration'),
    ('settings.write',    'সেটিংস পরিবর্তন',         'সাইটের আচরণ বদলানো যায়', 'Change how the platform behaves'),
    ('security.ip.read', 'আইপি ইতিহাস পড়া', 'সদস্যের অ্যাকাউন্টের সঙ্গে যুক্ত আইপি ঠিকানা দেখা যায়', 'Read IP addresses associated with member accounts'),
    ('security.ip.manage', 'স্থায়ী আইপি নিষেধাজ্ঞা', 'আইপি ঠিকানা স্থায়ীভাবে নিষিদ্ধ বা নিষেধাজ্ঞা প্রত্যাহার করা যায়', 'Permanently ban an IP address or revoke that ban'),
    ('shop.review',       'দোকান পর্যালোচনা',         'দোকানের আবেদন দেখা ও মন্তব্য করা যায়', 'See and comment on shop applications'),
    ('status.postmortem', 'ঘটনা পরবর্তী পর্যালোচনা',   'ঘটনার পরে কী ঘটেছিল ও কীভাবে ধরা পড়ত তা লেখা যায়', 'Write the review after an incident'),
    ('status.write',      'স্ট্যাটাস লেখা',           'সবার জন্য স্ট্যাটাস বিজ্ঞপ্তি দেওয়া যায়', 'Post a status update for everybody'),
    ('verification.read', 'যাচাইকরণ পড়া',            'কতগুলো যাচাই হয়েছে তার সারসংক্ষেপ দেখা যায়', 'See aggregate verification activity'),
    ('community.trusted', 'বিশ্বস্ত সদস্য', 'সদস্যকে সীমিত প্রকাশনার সরঞ্জাম ব্যবহারের জন্য বিশ্বস্ত হিসেবে চিহ্নিত করা যায়', 'Mark a member as trusted for limited publishing tools'),
    ('moderation.spam', 'স্প্যাম মডারেশন', 'স্প্যাম রিপোর্ট পর্যালোচনা ও প্রয়োজনীয় ব্যবস্থা নেওয়া যায়', 'Review spam reports and take the required moderation action'),
    ('tags.manage', 'ট্যাগ পরিচালনা', 'ট্যাগের উপনাম তৈরি ও পরিচালনা করা যায়', 'Create and manage tag aliases');
$$;

revoke all on function bsdc_permission_copy() from public, anon;
grant execute on function bsdc_permission_copy() to authenticated, service_role;

-- These routines enforce their own permission checks. Keep both the member
-- console path and the backend service path executable; never leave them
-- executable through PUBLIC or an anonymous key.
revoke all on function public.create_tag_alias(text, text) from public, anon;
revoke all on function public.moderate_spam(uuid, text, text) from public, anon;
revoke all on function public.suspend_account(text, text, timestamptz) from public, anon;
revoke all on function public.restore_account(text, text) from public, anon;
revoke all on function public.grant_trusted_user(text, text, timestamptz) from public, anon;

grant execute on function public.create_tag_alias(text, text)
  to authenticated, service_role;
grant execute on function public.moderate_spam(uuid, text, text)
  to authenticated, service_role;
grant execute on function public.suspend_account(text, text, timestamptz)
  to authenticated, service_role;
grant execute on function public.restore_account(text, text)
  to authenticated, service_role;
grant execute on function public.grant_trusted_user(text, text, timestamptz)
  to authenticated, service_role;
