-- ---------------------------------------------------------------------------
-- 0157_undal_categories_seed.sql — the category tree, as data.
--
-- The brief asks for 100+ categories and subcategories. They live in a migration
-- rather than in application code because:
--
--   * they are reference data every surface reads (customer rails, vendor menu,
--     admin tree, ranking medians) and none of them may disagree;
--   * a category is a stable identifier that orders, menus and analytics will
--     point at for years, so it needs a version history, not a deploy;
--   * `insert ... on conflict (slug) do update` makes this safe to replay, so it
--     runs on every database push without duplicating anything.
--
-- Naming: `slug` is the permanent identifier (ASCII, never translated);
-- `name_bn` and `name_en` are what a human reads. The two never get out of sync
-- because they are inserted together.
--
-- Replay-safe: idempotent, and a re-run updates names and ordering to match this
-- file, which is what "the migration is the source of truth" means.
-- ---------------------------------------------------------------------------

set search_path = public, undal, pg_temp;

-- ---------------------------------------------------------------------------
-- Top-level categories
-- ---------------------------------------------------------------------------

insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
values
  ('restaurants',    'রেস্টুরেন্ট',        'Restaurants',        null,   10),
  ('home-kitchen',   'হোম কিচেন',          'Home Kitchen',       null,   20),
  ('fast-food',      'ফাস্ট ফুড',          'Fast Food',          null,   30),
  ('biryani',        'বিরিয়ানি',           'Biryani',            null,   40),
  ('deshi',          'দেশি খাবার',         'Deshi Food',         null,   50),
  ('street-food',    'স্ট্রিট ফুড',        'Street Food',        null,   60),
  ('bakery',         'বেকারি',             'Bakery',             null,   70),
  ('dessert',        'মিষ্টি ও ডেজার্ট',    'Sweets & Dessert',   null,   80),
  ('beverage',       'পানীয়',              'Beverages',          null,   90),
  ('grocery',        'মুদি',               'Grocery',            null,  100),
  ('vegetable',      'সবজি',               'Vegetables',         null,  110),
  ('meat-fish',      'মাছ ও মাংস',         'Meat & Fish',        null,  120),
  ('dairy-egg',      'দুধ ও ডিম',          'Dairy & Eggs',       null,  130),
  ('frozen',         'ফ্রোজেন ফুড',        'Frozen Food',        null,  140),
  ('snacks',         'স্ন্যাকস',            'Snacks',             null,  150),
  ('health',         'স্বাস্থ্য ও ওষুধ',     'Health & Medicine',  null,  160),
  ('household',      'ঘরের সামগ্রী',        'Household',          null,  170),
  ('baby',           'শিশু সামগ্রী',        'Baby Care',          null,  180),
  ('personal-care',  'ব্যক্তিগত যত্ন',      'Personal Care',      null,  190),
  ('stationery',     'স্টেশনারি',           'Stationery',         null,  200)
on conflict (slug) do update
  set name_bn = excluded.name_bn,
      name_en = excluded.name_en,
      sort    = excluded.sort,
      active  = true;

-- ---------------------------------------------------------------------------
-- Subcategories — keyed to the parent slug, so the file reads top-down.
--
-- Each row resolves its parent by slug rather than by a hard-coded uuid: the
-- uuids are generated, and a seed that quoted them would break on the next
-- database.
-- ---------------------------------------------------------------------------

insert into undal.undal_categories (slug, name_bn, name_en, parent_id, sort)
select child.slug, child.name_bn, child.name_en, parent.id, child.sort
from (values
  -- restaurants
  ('restaurant-chinese',    'চাইনিজ',              'Chinese',               'restaurants',  10),
  ('restaurant-thai',       'থাই',                 'Thai',                  'restaurants',  20),
  ('restaurant-indian',     'ইন্ডিয়ান',             'Indian',                'restaurants',  30),
  ('restaurant-mughlai',    'মুঘলাই',               'Mughlai',               'restaurants',  40),
  ('restaurant-continental','কন্টিনেন্টাল',        'Continental',           'restaurants',  50),
  ('restaurant-kebab',      'কাবাব',                'Kebab',                 'restaurants',  60),
  ('restaurant-seafood',    'সি ফুড',               'Seafood',               'restaurants',  70),
  ('restaurant-buffet',     'বুফে',                 'Buffet',                'restaurants',  80),
  -- home kitchen
  ('home-gudhok',           'গৃহিণীর হাতের রান্না',  'Home Cooked',           'home-kitchen', 10),
  ('home-tiffin',           'টিফিন সার্ভিস',        'Tiffin Service',        'home-kitchen', 20),
  ('home-catering',         'ক্যাটারিং',             'Catering',              'home-kitchen', 30),
  ('home-pitha',            'পিঠা ও নাশতা',         'Pitha & Nasta',         'home-kitchen', 40),
  ('home-guest-cook',       'বাবুর্চি সার্ভিস',      'Guest Cook',            'home-kitchen', 50),
  -- fast food
  ('fast-burger',           'বার্গার',               'Burger',                'fast-food',    10),
  ('fast-pizza',            'পিজ্জা',                'Pizza',                 'fast-food',    20),
  ('fast-fried-chicken',    'ফ্রায়েড চিকেন',        'Fried Chicken',         'fast-food',    30),
  ('fast-sandwich',         'স্যান্ডউইচ',            'Sandwich',              'fast-food',    40),
  ('fast-wrap',             'র‍্যাপ ও শর্মা',          'Wrap & Shawarma',       'fast-food',    50),
  ('fast-fries',            'ফ্রেঞ্চ ফ্রাই',         'Fries',                 'fast-food',    60),
  ('fast-hotdog',           'হট ডগ',                'Hot Dog',               'fast-food',    70),
  ('fast-noodles',          'নুডলস',                'Noodles',               'fast-food',    80),
  -- biryani
  ('biryani-mutton',        'মাটন বিরিয়ানি',        'Mutton Biryani',        'biryani',      10),
  ('biryani-beef',          'বিফ বিরিয়ানি',         'Beef Biryani',          'biryani',      20),
  ('biryani-chicken',       'চিকেন বিরিয়ানি',       'Chicken Biryani',       'biryani',      30),
  ('biryani-kacchi',        'কাচ্চি বিরিয়ানি',      'Kacchi Biryani',        'biryani',      40),
  ('biryani-tehari',        'তেহারি',                'Tehari',                'biryani',      50),
  ('biryani-hyderabadi',    'হায়দ্রাবাদি',           'Hyderabadi',            'biryani',      60),
  -- deshi
  ('deshi-rice',            'ভাত ও তরকারি',         'Rice & Curry',          'deshi',        10),
  ('deshi-fish-curry',      'মাছের তরকারি',          'Fish Curry',            'deshi',        20),
  ('deshi-beef',            'গরুর মাংস',             'Beef',                  'deshi',        30),
  ('deshi-mutton',          'খাসির মাংস',            'Mutton',                'deshi',        40),
  ('deshi-chicken',         'মুরগির মাংস',           'Chicken',               'deshi',        50),
  ('deshi-khichuri',        'খিচুড়ি',                'Khichuri',              'deshi',        60),
  ('deshi-panta',           'পান্তা ও ইলিশ',         'Panta & Ilish',         'deshi',        70),
  ('deshi-vorta',           'ভর্তা',                  'Bhorta',                'deshi',        80),
  ('deshi-dal',             'ডাল',                   'Dal',                   'deshi',        90),
  -- street food
  ('street-fuchka',         'ফুচকা',                 'Fuchka',                'street-food',  10),
  ('street-chotpoti',       'চটপটি',                 'Chotpoti',              'street-food',  20),
  ('street-roll',           'রোল',                   'Roll',                  'street-food',  30),
  ('street-paratha',        'পরোটা',                 'Paratha',               'street-food',  40),
  ('street-haleem',         'হালিম',                 'Haleem',                'street-food',  50),
  ('street-jhalmuri',       'ঝালমুড়ি',               'Jhalmuri',              'street-food',  60),
  ('street-samosa',         'সিঙ্গারা ও সমুচা',      'Singara & Samosa',      'street-food',  70),
  ('street-grill',          'গ্রিল ও ভুনা',          'Grill & Bhuna',         'street-food',  80),
  -- bakery
  ('bakery-bread',          'পাউরুটি',               'Bread',                 'bakery',       10),
  ('bakery-cake',           'কেক',                   'Cake',                  'bakery',       20),
  ('bakery-pastry',         'পেস্ট্রি',               'Pastry',                'bakery',       30),
  ('bakery-biscuit',        'বিস্কুট',                'Biscuit',               'bakery',       40),
  ('bakery-croissant',      'ক্রসাঁ',                 'Croissant',             'bakery',       50),
  ('bakery-bun',            'বান',                   'Bun',                   'bakery',       60),
  -- dessert
  ('dessert-sweet',         'মিষ্টি',                 'Sweets',                'dessert',      10),
  ('dessert-roshogolla',    'রসগোল্লা',              'Roshogolla',            'dessert',      20),
  ('dessert-doi',           'দই',                    'Yogurt',                'dessert',      30),
  ('dessert-firni',         'ফিরনি',                  'Firni',                 'dessert',      40),
  ('dessert-icecream',      'আইসক্রিম',              'Ice Cream',             'dessert',      50),
  ('dessert-halwa',         'হালুয়া',                 'Halwa',                 'dessert',      60),
  ('dessert-payesh',        'পায়েস',                 'Payesh',                'dessert',      70),
  -- beverages
  ('beverage-tea',          'চা',                   'Tea',                   'beverage',     10),
  ('beverage-coffee',       'কফি',                  'Coffee',                'beverage',     20),
  ('beverage-juice',        'জুস',                  'Juice',                 'beverage',     30),
  ('beverage-lassi',        'লাচ্ছি',                'Lassi',                 'beverage',     40),
  ('beverage-borhani',      'বোরহানি',               'Borhani',               'beverage',     50),
  ('beverage-smoothie',     'স্মুদি',                 'Smoothie',              'beverage',     60),
  ('beverage-water',        'পানি',                  'Water',                 'beverage',     70),
  ('beverage-soft-drink',   'কোল্ড ড্রিংক',          'Soft Drink',            'beverage',     80),
  -- grocery
  ('grocery-rice',          'চাল',                   'Rice',                  'grocery',      10),
  ('grocery-oil',           'তেল',                   'Oil',                   'grocery',      20),
  ('grocery-spice',         'মসলা',                  'Spices',                'grocery',      30),
  ('grocery-flour',         'আটা ও ময়দা',           'Flour',                 'grocery',      40),
  ('grocery-lentil',        'ডাল',                   'Lentils',               'grocery',      50),
  ('grocery-sugar',         'চিনি ও গুড়',            'Sugar & Gur',           'grocery',      60),
  ('grocery-tea-bag',       'চা পাতা',               'Tea Leaves',            'grocery',      70),
  ('grocery-sauce',         'সস ও কেচাপ',           'Sauce & Ketchup',       'grocery',      80),
  ('grocery-noodle',        'প্যাকেট নুডলস',         'Packet Noodles',        'grocery',      90),
  ('grocery-canned',        'ক্যান ফুড',             'Canned Food',           'grocery',     100),
  -- vegetable
  ('vegetable-leafy',       'শাক',                   'Leafy Greens',          'vegetable',    10),
  ('vegetable-root',        'মূল ও কন্দ',            'Root Vegetables',       'vegetable',    20),
  ('vegetable-gourd',       'লাউ ও কুমড়া',           'Gourd & Pumpkin',       'vegetable',    30),
  ('vegetable-tomato',      'টমেটো ও বেগুন',         'Tomato & Brinjal',      'vegetable',    40),
  ('vegetable-onion',       'পেঁয়াজ ও রসুন',         'Onion & Garlic',        'vegetable',    50),
  ('vegetable-potato',      'আলু',                   'Potato',                'vegetable',    60),
  -- meat fish
  ('meat-beef',             'গরুর মাংস',             'Beef',                  'meat-fish',    10),
  ('meat-mutton',           'খাসির মাংস',            'Mutton',                'meat-fish',    20),
  ('meat-chicken',          'মুরগি',                 'Chicken',               'meat-fish',    30),
  ('meat-duck',             'হাঁস',                  'Duck',                  'meat-fish',    40),
  ('fish-hilsha',           'ইলিশ',                  'Hilsha',                'meat-fish',    50),
  ('fish-rui',              'রুই',                   'Rui',                   'meat-fish',    60),
  ('fish-prawn',            'চিংড়ি',                 'Prawn',                 'meat-fish',    70),
  ('fish-dried',            'শুটকি',                 'Dried Fish',            'meat-fish',    80),
  -- dairy egg
  ('dairy-milk',            'দুধ',                   'Milk',                  'dairy-egg',    10),
  ('dairy-curd',            'দই',                    'Curd',                  'dairy-egg',    20),
  ('dairy-butter',          'মাখন ও ঘি',             'Butter & Ghee',         'dairy-egg',    30),
  ('dairy-cheese',          'চিজ',                   'Cheese',                'dairy-egg',    40),
  -- Not 'dairy-egg': that slug is the top-level category above, and pointing a
  -- category at itself is a cycle the 0158 guard rejects — correctly. The guard
  -- caught this on the very first replay of the seed.
  ('dairy-eggs',            'ডিম',                   'Eggs',                  'dairy-egg',    50),
  -- frozen
  ('frozen-paratha',        'ফ্রোজেন পরোটা',         'Frozen Paratha',        'frozen',       10),
  ('frozen-samosa',         'ফ্রোজেন সমুচা',         'Frozen Samosa',         'frozen',       20),
  ('frozen-nuggets',        'নাগেটস',                'Nuggets',               'frozen',       30),
  ('frozen-vegetable',      'ফ্রোজেন সবজি',          'Frozen Vegetables',     'frozen',       40),
  ('frozen-icecream',       'আইসক্রিম',              'Ice Cream',             'frozen',       50),
  -- snacks
  ('snacks-chips',          'চিপস',                  'Chips',                 'snacks',       10),
  ('snacks-chanachur',      'চানাচুর',               'Chanachur',             'snacks',       20),
  ('snacks-nuts',           'বাদাম',                 'Nuts',                  'snacks',       30),
  ('snacks-biscuit',        'বিস্কুট',                'Biscuit',               'snacks',       40),
  ('snacks-chocolate',      'চকলেট',                 'Chocolate',             'snacks',       50),
  -- health
  ('health-otc',            'জ্বর ও ব্যথার ঔষধ',     'Fever & Pain',          'health',       10),
  ('health-first-aid',      'ফার্স্ট এইড',           'First Aid',             'health',       20),
  ('health-ors',            'ওরস্যালাইন',            'ORS',                   'health',       30),
  ('health-mask',           'মাস্ক ও স্যানিটাইজার',   'Mask & Sanitiser',      'health',       40),
  ('health-vitamin',        'ভিটামিন',                'Vitamins',              'health',       50),
  -- household
  ('household-cleaner',     'ক্লিনার ও ডিটারজেন্ট',   'Cleaner & Detergent',   'household',    10),
  ('household-tissue',      'টিস্যু পেপার',           'Tissue Paper',          'household',    20),
  ('household-mosquito',    'মশার কয়েল',            'Mosquito Repellent',    'household',    30),
  ('household-kitchen',     'কিচেন সামগ্রী',          'Kitchen Supplies',      'household',    40),
  ('household-battery',     'ব্যাটারি ও বাল্ব',        'Battery & Bulb',        'household',    50),
  -- baby
  ('baby-diaper',           'ডায়াপার',               'Diapers',               'baby',         10),
  ('baby-formula',          'ফর্মুলা দুধ',            'Formula Milk',          'baby',         20),
  ('baby-food',             'শিশু খাবার',            'Baby Food',             'baby',         30),
  ('baby-care',             'শিশু যত্ন',              'Baby Care',             'baby',         40),
  -- personal care
  ('care-soap',             'সাবান ও শ্যাম্পু',       'Soap & Shampoo',        'personal-care',10),
  ('care-toothpaste',       'টুথপেস্ট',              'Toothpaste',            'personal-care',20),
  ('care-shaving',          'শেভিং সামগ্রী',         'Shaving',               'personal-care',30),
  ('care-skincare',         'স্কিন কেয়ার',           'Skincare',              'personal-care',40),
  ('care-sanitary',         'স্যানিটারি ন্যাপকিন',   'Sanitary Napkin',       'personal-care',50),
  -- stationery
  ('stationery-pen',        'কলম ও পেন্সিল',         'Pen & Pencil',          'stationery',   10),
  ('stationery-paper',      'খাতা ও কাগজ',           'Notebook & Paper',      'stationery',   20),
  ('stationery-print',      'প্রিন্ট ও ফটোকপি',       'Print & Photocopy',     'stationery',   30)
) as child(slug, name_bn, name_en, parent_slug, sort)
join undal.undal_categories parent on parent.slug = child.parent_slug
on conflict (slug) do update
  set name_bn   = excluded.name_bn,
      name_en   = excluded.name_en,
      parent_id = excluded.parent_id,
      sort      = excluded.sort,
      active    = true;

-- ---------------------------------------------------------------------------
-- Restore the session search_path.
-- ---------------------------------------------------------------------------
--
-- This file sets `search_path` at session level (beginning of the file, and again
-- for some functions), which is how `undal` is reachable unqualified. Left set,
-- it leaks into every statement that runs after this migration on the same
-- connection — and `main-site`'s harness replays the whole migration directory
-- through one connection. Its next statement mentions `citext`, which lives in
-- `extensions`, and `extensions` is no longer on the path, so an unrelated
-- product's proof failed with `type "citext" does not exist`.
--
-- A migration must not change the session it is applied in. Restore the path the
-- session had on entry.
set search_path = public, extensions, pg_temp;
