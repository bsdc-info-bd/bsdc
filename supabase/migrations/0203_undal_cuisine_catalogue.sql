
-- ---------------------------------------------------------------------------
-- 0203 — The cuisine catalogue, flattened for the picker — R45, `0201`.
--
-- The brief asks for one thing the tree did not yet answer: a vendor picks a cuisine from a list
-- of **more than a hundred** categories and sub-categories, with search, and the list has two
-- properties the screen depends on.
--
--   1. **It is leaves, not sections.** `restaurants` is a heading and `restaurant-chinese` is a
--      cuisine. The picker offers the second, `save_onboarding_profile` refuses the first, and
--      both read this same tree — so a heading cannot be selected by hand or by a stale app.
--   2. **It is a query, not a constant.** The app ships a fallback list so a screen draws before
--      the network answers, but the catalogue itself is `cuisine_catalogue()`: a cuisine added
--      by a later migration appears in every installed app without a release.
--
-- What this file adds is the leaves the picker needs and `0157` does not carry — real dishes a
-- Sylhet kitchen cooks, which is the difference between a category list that looks complete and
-- one a cook can use. Every insert is `on conflict do nothing`: `0157`'s rows are the seed and
-- are never rewritten here.
-- ---------------------------------------------------------------------------

set search_path = public, extensions, pg_temp;


-- Fast food
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('fast-burger', 'Burger', 'Burger', 10),
    ('fast-pizza', 'Pizza', 'Pizza', 20),
    ('fast-fried-chicken', 'Fried Chicken', 'Fried Chicken', 30),
    ('fast-sandwich', 'Sandwich', 'Sandwich', 40),
    ('fast-wrap', 'Wrap & Shawarma', 'Wrap & Shawarma', 50),
    ('fast-fries', 'Fries', 'Fries', 60),
    ('fast-hotdog', 'Hot Dog', 'Hot Dog', 70),
    ('fast-noodles', 'Noodles', 'Noodles', 80),
    ('fast-shawarma', 'শাওয়ারমা', 'Shawarma', 90),
    ('fast-burger-beef', 'বিফ বার্গার', 'Beef burger', 100)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'fast-food'
on conflict (slug) do nothing;

-- Biryani
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('biryani-mutton', 'Mutton Biryani', 'Mutton Biryani', 10),
    ('biryani-beef', 'Beef Biryani', 'Beef Biryani', 20),
    ('biryani-chicken', 'Chicken Biryani', 'Chicken Biryani', 30),
    ('biryani-kacchi', 'Kacchi Biryani', 'Kacchi Biryani', 40),
    ('biryani-tehari', 'Tehari', 'Tehari', 50),
    ('biryani-hyderabadi', 'Hyderabadi', 'Hyderabadi', 60),
    ('biryani-morog-polao', 'মোরগ পোলাও', 'Morog polao', 70),
    ('biryani-akar', 'আখনি', 'Akhni', 80)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'biryani'
on conflict (slug) do nothing;

-- Deshi
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('deshi-rice', 'Rice & Curry', 'Rice & Curry', 10),
    ('deshi-fish-curry', 'Fish Curry', 'Fish Curry', 20),
    ('deshi-beef', 'Beef', 'Beef', 30),
    ('deshi-mutton', 'Mutton', 'Mutton', 40),
    ('deshi-chicken', 'Chicken', 'Chicken', 50),
    ('deshi-khichuri', 'Khichuri', 'Khichuri', 60),
    ('deshi-panta', 'Panta & Ilish', 'Panta & Ilish', 70),
    ('deshi-vorta', 'Bhorta', 'Bhorta', 80),
    ('deshi-dal', 'Dal', 'Dal', 90),
    ('deshi-bhuna', 'বিফ ভুনা', 'Beef bhuna', 100),
    ('deshi-kofta', 'কোফতা', 'Kofta', 110),
    ('deshi-muri', 'মুড়ি', 'Muri', 120),
    ('deshi-hilsa', 'ইলিশ', 'Hilsa', 130),
    ('deshi-prawn', 'চিংড়ি মালাইকারি', 'Prawn malai', 140),
    ('deshi-egg-curry', 'ডিমের ঝোল', 'Egg curry', 150)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'deshi'
on conflict (slug) do nothing;

-- Street food
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('street-fuchka', 'Fuchka', 'Fuchka', 10),
    ('street-chotpoti', 'Chotpoti', 'Chotpoti', 20),
    ('street-roll', 'Roll', 'Roll', 30),
    ('street-paratha', 'Paratha', 'Paratha', 40),
    ('street-haleem', 'Haleem', 'Haleem', 50),
    ('street-jhalmuri', 'Jhalmuri', 'Jhalmuri', 60),
    ('street-samosa', 'Singara & Samosa', 'Singara & Samosa', 70),
    ('street-grill', 'Grill & Bhuna', 'Grill & Bhuna', 80),
    ('street-bhuna', 'ভুনা', 'Bhuna', 90),
    ('street-shingara', 'সিঙাড়া', 'Shingara', 100),
    ('street-mughlai-porota', 'মুগলাই পরোটা', 'Mughlai porota', 110),
    ('street-chicken-fry', 'চিকেন ফ্রাই', 'Chicken fry', 120)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'street-food'
on conflict (slug) do nothing;

-- Bakery
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('bakery-bread', 'Bread', 'Bread', 10),
    ('bakery-cake', 'Cake', 'Cake', 20),
    ('bakery-pastry', 'Pastry', 'Pastry', 30),
    ('bakery-biscuit', 'Biscuit', 'Biscuit', 40),
    ('bakery-croissant', 'Croissant', 'Croissant', 50),
    ('bakery-bun', 'Bun', 'Bun', 60),
    ('bakery-pitha', 'পিঠা', 'Pitha', 70),
    ('bakery-cookie', 'কুকিজ', 'Cookie', 80),
    ('bakery-rusk', 'রাস্ক', 'Rusk', 90)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'bakery'
on conflict (slug) do nothing;

-- Dessert
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('dessert-sweet', 'Sweets', 'Sweets', 10),
    ('dessert-roshogolla', 'Roshogolla', 'Roshogolla', 20),
    ('dessert-doi', 'Yogurt', 'Yogurt', 30),
    ('dessert-firni', 'Firni', 'Firni', 40),
    ('dessert-icecream', 'Ice Cream', 'Ice Cream', 50),
    ('dessert-halwa', 'Halwa', 'Halwa', 60),
    ('dessert-payesh', 'Payesh', 'Payesh', 70),
    ('dessert-jilapi', 'জিলাপি', 'Jilapi', 80),
    ('dessert-kheer', 'ক্ষীর', 'Kheer', 90),
    ('dessert-cake', 'কেক', 'Cake', 100),
    ('dessert-pudding', 'পুডিং', 'Pudding', 110)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'dessert'
on conflict (slug) do nothing;

-- Beverages
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('beverage-tea', 'Tea', 'Tea', 10),
    ('beverage-coffee', 'Coffee', 'Coffee', 20),
    ('beverage-juice', 'Juice', 'Juice', 30),
    ('beverage-lassi', 'Lassi', 'Lassi', 40),
    ('beverage-borhani', 'Borhani', 'Borhani', 50),
    ('beverage-smoothie', 'Smoothie', 'Smoothie', 60),
    ('beverage-water', 'Water', 'Water', 70),
    ('beverage-soft-drink', 'Soft Drink', 'Soft Drink', 80),
    ('beverage-milk-tea', 'দুধ চা', 'Milk tea', 90),
    ('beverage-faluda', 'ফালুদা', 'Faluda', 100),
    ('beverage-lemonade', 'লেমনেড', 'Lemonade', 110)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'beverage'
on conflict (slug) do nothing;

-- Restaurant kitchens
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('restaurant-chinese', 'Chinese', 'Chinese', 10),
    ('restaurant-thai', 'Thai', 'Thai', 20),
    ('restaurant-indian', 'Indian', 'Indian', 30),
    ('restaurant-mughlai', 'Mughlai', 'Mughlai', 40),
    ('restaurant-continental', 'Continental', 'Continental', 50),
    ('restaurant-kebab', 'Kebab', 'Kebab', 60),
    ('restaurant-seafood', 'Seafood', 'Seafood', 70),
    ('restaurant-buffet', 'Buffet', 'Buffet', 80),
    ('restaurant-bangladeshi', 'বাংলাদেশি', 'Bangladeshi', 90),
    ('restaurant-pakistani', 'পাকিস্তানি', 'Pakistani', 100),
    ('restaurant-arabic', 'আরবি', 'Arabic', 110),
    ('restaurant-nepali', 'নেপালি', 'Nepali', 120),
    ('restaurant-pizza', 'পিজ্জা কিচেন', 'Pizza kitchen', 130),
    ('restaurant-sushi', 'সুশি', 'Sushi', 140),
    ('restaurant-vegan', 'ভেগান', 'Vegan', 150),
    ('restaurant-steak', 'স্টেক', 'Steak', 160),
    ('restaurant-fast-casual', 'ফাস্ট ক্যাজুয়াল', 'Fast casual', 170),
    ('restaurant-cafe', 'ক্যাফে', 'Cafe', 180)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'restaurants'
on conflict (slug) do nothing;

-- Home kitchen
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('home-gudhok', 'Home Cooked', 'Home Cooked', 10),
    ('home-tiffin', 'Tiffin Service', 'Tiffin Service', 20),
    ('home-catering', 'Catering', 'Catering', 30),
    ('home-pitha', 'Pitha & Nasta', 'Pitha & Nasta', 40),
    ('home-guest-cook', 'Guest Cook', 'Guest Cook', 50),
    ('home-mezban', 'মেজবানি', 'Mezban', 60),
    ('home-pudding', 'পুডিং', 'Pudding', 70),
    ('home-dal', 'ঘরের ডাল', 'Home dal', 80),
    ('home-khichuri', 'ঘরের খিচুড়ি', 'Home khichuri', 90),
    ('home-biryani', 'ঘরের বিরিয়ানি', 'Home biryani', 100),
    ('home-shemai', 'সেমাই', 'Shemai', 110)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'home-kitchen'
on conflict (slug) do nothing;

-- Snacks
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('snacks-chips', 'Chips', 'Chips', 10),
    ('snacks-chanachur', 'Chanachur', 'Chanachur', 20),
    ('snacks-nuts', 'Nuts', 'Nuts', 30),
    ('snacks-biscuit', 'Biscuit', 'Biscuit', 40),
    ('snacks-chocolate', 'Chocolate', 'Chocolate', 50),
    ('snacks-jhalmuri', 'ঝালমুড়ি', 'Jhalmuri', 60),
    ('snacks-chanachur-mix', 'চানাচুর মিক্স', 'Chanachur mix', 70),
    ('snacks-peanut', 'বাদাম', 'Peanut', 80)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'snacks'
on conflict (slug) do nothing;

-- Grocery
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('grocery-rice', 'Rice', 'Rice', 10),
    ('grocery-oil', 'Oil', 'Oil', 20),
    ('grocery-spice', 'Spices', 'Spices', 30),
    ('grocery-flour', 'Flour', 'Flour', 40),
    ('grocery-lentil', 'Lentils', 'Lentils', 50),
    ('grocery-sugar', 'Sugar & Gur', 'Sugar & Gur', 60),
    ('grocery-tea-bag', 'Tea Leaves', 'Tea Leaves', 70),
    ('grocery-sauce', 'Sauce & Ketchup', 'Sauce & Ketchup', 80),
    ('grocery-noodle', 'Packet Noodles', 'Packet Noodles', 90),
    ('grocery-canned', 'Canned Food', 'Canned Food', 100),
    ('grocery-bread', 'পাউরুটি', 'Bread', 110),
    ('grocery-egg', 'ডিম', 'Eggs', 120),
    ('grocery-salt', 'লবণ', 'Salt', 130),
    ('grocery-ghee', 'ঘি', 'Ghee', 140),
    ('grocery-honey', 'মধু', 'Honey', 150)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'grocery'
on conflict (slug) do nothing;

-- Vegetables
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('vegetable-leafy', 'Leafy Greens', 'Leafy Greens', 10),
    ('vegetable-root', 'Root Vegetables', 'Root Vegetables', 20),
    ('vegetable-gourd', 'Gourd & Pumpkin', 'Gourd & Pumpkin', 30),
    ('vegetable-tomato', 'Tomato & Brinjal', 'Tomato & Brinjal', 40),
    ('vegetable-onion', 'Onion & Garlic', 'Onion & Garlic', 50),
    ('vegetable-potato', 'Potato', 'Potato', 60),
    ('vegetable-cucumber', 'Cucumber', 'Cucumber', 70),
    ('vegetable-carrot', 'Carrot', 'Carrot', 80),
    ('vegetable-bean', 'Beans', 'Beans', 90)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'vegetable'
on conflict (slug) do nothing;

-- Meat & fish
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('meat-beef', 'Beef', 'Beef', 10),
    ('meat-mutton', 'Mutton', 'Mutton', 20),
    ('meat-chicken', 'Chicken', 'Chicken', 30),
    ('meat-duck', 'Duck', 'Duck', 40),
    ('fish-hilsha', 'Hilsha', 'Hilsha', 50),
    ('fish-rui', 'Rui', 'Rui', 60),
    ('fish-prawn', 'Prawn', 'Prawn', 70),
    ('fish-dried', 'Dried Fish', 'Dried Fish', 80),
    ('meat-goat', 'ছাগলের মাংস', 'Goat', 90),
    ('fish-tilapia', 'তেলাপিয়া', 'Tilapia', 100),
    ('fish-catfish', 'মাগুর', 'Catfish', 110),
    ('fish-pomfret', 'রূপচাঁদা', 'Pomfret', 120)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'meat-fish'
on conflict (slug) do nothing;

-- Dairy & eggs
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('dairy-milk', 'Milk', 'Milk', 10),
    ('dairy-curd', 'Curd', 'Curd', 20),
    ('dairy-butter', 'Butter & Ghee', 'Butter & Ghee', 30),
    ('dairy-cheese', 'Cheese', 'Cheese', 40),
    ('dairy-eggs', 'Eggs', 'Eggs', 50),
    ('dairy-yogurt', 'দই', 'Yogurt', 60),
    ('dairy-paneer', 'পনির', 'Paneer', 70),
    ('dairy-powder-milk', 'গুঁড়া দুধ', 'Powder milk', 80)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'dairy-egg'
on conflict (slug) do nothing;

-- Frozen
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('frozen-paratha', 'Frozen Paratha', 'Frozen Paratha', 10),
    ('frozen-samosa', 'Frozen Samosa', 'Frozen Samosa', 20),
    ('frozen-nuggets', 'Nuggets', 'Nuggets', 30),
    ('frozen-vegetable', 'Frozen Vegetables', 'Frozen Vegetables', 40),
    ('frozen-icecream', 'Ice Cream', 'Ice Cream', 50),
    ('frozen-fries', 'ফ্রোজেন ফ্রাই', 'Frozen fries', 60),
    ('frozen-chicken', 'ফ্রোজেন চিকেন', 'Frozen chicken', 70)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'frozen'
on conflict (slug) do nothing;

-- Health
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('health-otc', 'Fever & Pain', 'Fever & Pain', 10),
    ('health-first-aid', 'First Aid', 'First Aid', 20),
    ('health-ors', 'ORS', 'ORS', 30),
    ('health-mask', 'Mask & Sanitiser', 'Mask & Sanitiser', 40),
    ('health-vitamin', 'Vitamins', 'Vitamins', 50),
    ('health-sanitiser', 'স্যানিটাইজার', 'Sanitiser', 60),
    ('health-thermometer', 'থার্মোমিটার', 'Thermometer', 70)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'health'
on conflict (slug) do nothing;

-- Household
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('household-cleaner', 'Cleaner & Detergent', 'Cleaner & Detergent', 10),
    ('household-tissue', 'Tissue Paper', 'Tissue Paper', 20),
    ('household-mosquito', 'Mosquito Repellent', 'Mosquito Repellent', 30),
    ('household-kitchen', 'Kitchen Supplies', 'Kitchen Supplies', 40),
    ('household-battery', 'Battery & Bulb', 'Battery & Bulb', 50),
    ('household-match', 'দিয়াশলাই', 'Match box', 60),
    ('household-candle', 'মোমবাতি', 'Candle', 70)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'household'
on conflict (slug) do nothing;

-- Baby care
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('baby-diaper', 'Diapers', 'Diapers', 10),
    ('baby-formula', 'Formula Milk', 'Formula Milk', 20),
    ('baby-food', 'Baby Food', 'Baby Food', 30),
    ('baby-care', 'Baby Care', 'Baby Care', 40),
    ('baby-wipes', 'বেবি ওয়াইপস', 'Wipes', 50),
    ('baby-cereal', 'বেবি সিরিয়াল', 'Baby cereal', 60)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'baby'
on conflict (slug) do nothing;

-- Personal care
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('care-soap', 'Soap & Shampoo', 'Soap & Shampoo', 10),
    ('care-toothpaste', 'Toothpaste', 'Toothpaste', 20),
    ('care-shaving', 'Shaving', 'Shaving', 30),
    ('care-skincare', 'Skincare', 'Skincare', 40),
    ('care-sanitary', 'Sanitary Napkin', 'Sanitary Napkin', 50),
    ('care-shampoo', 'শ্যাম্পু', 'Shampoo', 60),
    ('care-handwash', 'হ্যান্ডওয়াশ', 'Hand wash', 70)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'personal-care'
on conflict (slug) do nothing;

-- Stationery
insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select v.slug, v.name_bn, v.name_en, parent.id, v.sort
  from (values
    ('stationery-pen', 'Pen & Pencil', 'Pen & Pencil', 10),
    ('stationery-paper', 'Notebook & Paper', 'Notebook & Paper', 20),
    ('stationery-print', 'Print & Photocopy', 'Print & Photocopy', 30),
    ('stationery-notebook', 'খাতা', 'Notebook', 40),
    ('stationery-marker', 'মার্কার', 'Marker', 50)
  ) as v(slug, name_bn, name_en, sort)
  join undal.undal_categories parent on parent.slug = 'stationery'
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- The read the picker and the server both use
-- ---------------------------------------------------------------------------

/**
 * Every leaf a vendor can choose, grouped by its section, with a search term.
 *
 * `security definer` because it runs before there is a store and therefore before a category
 * policy would grant anything: an applicant who has not been approved must still see what they
 * might cook. It exposes the catalogue and nothing else.
 *
 * `p_search` matches the English name, the Bengali name, or the slug, so "burger" and "বার্গার"
 * find one row. An empty search returns the catalogue, which is what the screen groups.
 */
create or replace function undal.cuisine_catalogue(p_search text default '')
returns jsonb
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'slug', c.slug,
           'label', c.name_en,
           'labelBn', c.name_bn,
           'section', p.slug,
           'sectionLabel', p.name_en,
           'sectionLabelBn', p.name_bn,
           'sort', c.sort) order by p.sort, c.sort, c.slug), '[]'::jsonb)
    from undal.undal_categories c
    join undal.undal_categories p on p.id = c.parent_id
   where c.active and p.active
     and (
       btrim(coalesce(p_search, '')) = ''
       or c.name_en ilike '%' || btrim(p_search) || '%'
       or c.name_bn ilike '%' || btrim(p_search) || '%'
       or c.slug ilike '%' || btrim(p_search) || '%'
       or p.name_en ilike '%' || btrim(p_search) || '%'
     )
$$;

comment on function undal.cuisine_catalogue is
  'Every cuisine leaf, searchable in English and Bengali. The picker''s list and the server''s rule, in one read.';

/** How many leaves there are — the brief's "100+", counted rather than claimed. */
create or replace function undal.cuisine_count()
returns integer
language sql
stable
security definer
set search_path = undal, public, extensions, pg_temp
as $$
  select count(*)::integer
    from undal.undal_categories c
    join undal.undal_categories p on p.id = c.parent_id
   where c.active and p.active
$$;

grant execute on function undal.cuisine_catalogue(text) to anon, authenticated, service_role;
grant execute on function undal.cuisine_count() to anon, authenticated, service_role;

set search_path = public, extensions, pg_temp;
