/**
 * Every string a customer, vendor, rider or admin reads.
 *
 * Two languages, no fallback surprises: `t()` throws in development when a key
 * is missing rather than rendering `undefined`, and a test asserts the two
 * catalogues have identical key sets. Bengali is the default because the
 * audience is Bangladeshi; English is complete, not a partial translation.
 */

export const LOCALES = ['bn', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'bn';

export type MessageKey = keyof typeof messages.en;

const messages = {
  en: {
    'app.name': 'Undal',
    'app.tagline': 'Food, groceries and home kitchens — delivered.',

    'nav.home': 'Home',
    'nav.orders': 'Orders',
    'nav.cart': 'Cart',
    'nav.profile': 'Profile',
    'nav.help': 'Help',

    'action.retry': 'Try again',
    'action.continue': 'Continue',
    'action.cancel': 'Cancel',
    'action.save': 'Save',
    'action.back': 'Back',
    'action.close': 'Close',
    'action.orderNow': 'Order now',
    'action.viewStore': 'View store',
    'action.addToCart': 'Add to cart',
    'action.signIn': 'Sign in',

    'state.loading': 'Loading…',
    'state.offline': 'You are offline. Showing the last data we had.',
    'state.offline.checking': 'Connection lost. Checking…',
    'state.reconnected': 'You are back. Go online again?',

    'empty.vendors.title': 'No vendors available in your area yet.',
    'empty.vendors.body': 'We are adding kitchens near you. Try another area or check back soon.',
    'empty.menu.title': 'This store has not added any items yet.',
    'empty.orders.customer': 'You have not ordered yet.',
    'empty.orders.vendor': 'No orders right now. New orders appear here.',
    'empty.riders': 'No riders are available right now. Try again in a moment.',
    'empty.notifications': 'Nothing new.',
    'empty.invoices.rider': 'Your first invoice arrives on Friday.',
    'empty.invoices.vendor': 'Your first invoice arrives on Saturday.',
    'empty.outsideArea': 'Undal does not deliver to this address yet.',

    'error.generic': 'Something went wrong on our side.',
    'error.network': 'We could not reach Undal. Check your connection.',
    'error.session': 'Your session has expired. Please sign in again.',
    'error.forbidden': 'You do not have access to this.',
    'error.notFound': 'We could not find that.',

    'order.status.placed': 'Order placed',
    'order.status.confirmed': 'Confirmed by the kitchen',
    'order.status.preparing': 'Being prepared',
    'order.status.ready': 'Ready for pickup',
    'order.status.riderAssigned': 'Rider on the way to the kitchen',
    'order.status.pickedUp': 'Picked up',
    'order.status.onTheWay': 'On the way to you',
    'order.status.delivered': 'Delivered',
    'order.status.cancelled': 'Cancelled',
    'order.status.refunded': 'Refunded',

    'vendor.countdown': '{time} left — accept this order',
    'vendor.countdown.expired': 'This order was cancelled because the kitchen did not respond.',

    'rider.offer.payout': 'You earn {amount}',
    'rider.reject.unavailable': 'Another rider must be available before you can decline.',

    'legal.terms': 'Terms',
    'legal.privacy': 'Privacy',
    'action.getStarted': 'Get started',
    'site.why': 'Why Undal',
    'site.doors': 'Three ways in',
    'site.fact.cod': 'Cash on delivery — no advance payment.',
    'site.fact.smallOrder': 'A {fee}৳ small-order fee, {rider}৳ of which goes to the rider.',
    'site.fact.signIn': 'Sign in with phone and password — no SMS needed.',
    'site.door.customer.title': 'Order food',
    'site.door.customer.body': 'Restaurants, home kitchens and groceries in one app. Cash on delivery.',
    'site.door.partner.title': 'Sell with Undal',
    'site.door.partner.body': 'No monthly fee. {commission}% commission, and nothing else per order.',
    'site.door.rider.title': 'Ride with Undal',
    'site.door.rider.body': '৳{motorbike} per km by motorbike, ৳{bicycle} by bicycle. You choose your shifts.',

    'cod.lock.title': 'Cash reconciliation',
    'cod.lock.body':
      'You collected {amount} in cash. Undal cannot release your next shift until an admin verifies this remittance.',

    'a11y.skipToContent': 'Skip to content',
    'a11y.cartCount': '{count} items in the cart',
    'a11y.legalNav': 'Legal',
  },

  bn: {
    'app.name': 'আন্ডাল',
    'app.tagline': 'খাবার, মুদি ও হোম কিচেন — আপনার দরজায়।',

    'nav.home': 'হোম',
    'nav.orders': 'অর্ডার',
    'nav.cart': 'কার্ট',
    'nav.profile': 'প্রোফাইল',
    'nav.help': 'সহায়তা',

    'action.retry': 'আবার চেষ্টা করুন',
    'action.continue': 'চালিয়ে যান',
    'action.cancel': 'বাতিল',
    'action.save': 'সংরক্ষণ',
    'action.back': 'পিছনে',
    'action.close': 'বন্ধ',
    'action.orderNow': 'এখনই অর্ডার করুন',
    'action.viewStore': 'দোকান দেখুন',
    'action.addToCart': 'কার্টে যোগ করুন',
    'action.signIn': 'সাইন ইন',

    'state.loading': 'লোড হচ্ছে…',
    'state.offline': 'আপনি অফলাইনে আছেন। সর্বশেষ তথ্য দেখানো হচ্ছে।',
    'state.offline.checking': 'সংযোগ বিচ্ছিন্ন। যাচাই করা হচ্ছে…',
    'state.reconnected': 'আপনি আবার যুক্ত হয়েছেন। আবার অনলাইনে যাবেন?',

    'empty.vendors.title': 'আপনার এলাকায় এখনো কোনো বিক্রেতা নেই।',
    'empty.vendors.body': 'আপনার কাছাকাছি কিচেন যোগ করা হচ্ছে। অন্য এলাকা দেখুন বা একটু পরে আসুন।',
    'empty.menu.title': 'এই দোকান এখনো কোনো আইটেম যোগ করেনি।',
    'empty.orders.customer': 'আপনি এখনো অর্ডার করেননি।',
    'empty.orders.vendor': 'এখন কোনো অর্ডার নেই। নতুন অর্ডার এখানে আসবে।',
    'empty.riders': 'এখন কোনো রাইডার নেই। একটু পরে আবার চেষ্টা করুন।',
    'empty.notifications': 'নতুন কিছু নেই।',
    'empty.invoices.rider': 'আপনার প্রথম ইনভয়েস শুক্রবার আসবে।',
    'empty.invoices.vendor': 'আপনার প্রথম ইনভয়েস শনিবার আসবে।',
    'empty.outsideArea': 'এই ঠিকানায় এখনো আন্ডাল ডেলিভারি করে না।',

    'error.generic': 'আমাদের দিকে কিছু সমস্যা হয়েছে।',
    'error.network': 'আন্ডালে পৌঁছানো যায়নি। সংযোগ দেখুন।',
    'error.session': 'আপনার সেশন শেষ হয়েছে। আবার সাইন ইন করুন।',
    'error.forbidden': 'এতে আপনার প্রবেশাধিকার নেই।',
    'error.notFound': 'এটি পাওয়া যায়নি।',

    'order.status.placed': 'অর্ডার দেওয়া হয়েছে',
    'order.status.confirmed': 'কিচেন গ্রহণ করেছে',
    'order.status.preparing': 'প্রস্তুত হচ্ছে',
    'order.status.ready': 'পিকআপের জন্য প্রস্তুত',
    'order.status.riderAssigned': 'রাইডার কিচেনের পথে',
    'order.status.pickedUp': 'পিকআপ হয়েছে',
    'order.status.onTheWay': 'আপনার পথে',
    'order.status.delivered': 'ডেলিভারি হয়েছে',
    'order.status.cancelled': 'বাতিল হয়েছে',
    'order.status.refunded': 'ফেরত দেওয়া হয়েছে',

    'vendor.countdown': '{time} বাকি — অর্ডারটি গ্রহণ করুন',
    'vendor.countdown.expired': 'কিচেন সাড়া না দেওয়ায় অর্ডারটি বাতিল হয়েছে।',

    'rider.offer.payout': 'আপনি পাবেন {amount}',
    'rider.reject.unavailable': 'প্রত্যাখ্যান করার আগে অন্য একজন রাইডার উপলব্ধ থাকতে হবে।',

    'legal.terms': 'শর্তাবলী',
    'legal.privacy': 'গোপনীয়তা',
    'action.getStarted': 'শুরু করুন',
    'site.why': 'কেন আন্ডাল',
    'site.doors': 'তিনটি পথ',
    'site.fact.cod': 'ক্যাশ অন ডেলিভারি — অগ্রিম পেমেন্ট লাগবে না।',
    'site.fact.smallOrder': 'ছোট অর্ডার ফি {fee}৳, যার {rider}৳ রাইডার পান।',
    'site.fact.signIn': 'ফোন নম্বর ও পাসওয়ার্ড দিয়ে সাইন ইন — এসএমএস লাগে না।',
    'site.door.customer.title': 'খাবার অর্ডার করুন',
    'site.door.customer.body': 'রেস্টুরেন্ট, হোম কিচেন ও মুদি — একই অ্যাপে। ক্যাশ অন ডেলিভারি।',
    'site.door.partner.title': 'বিক্রেতা হোন',
    'site.door.partner.body': 'মাসিক ফি নেই। {commission}% কমিশন, প্রতি অর্ডারে এতটুকুই।',
    'site.door.rider.title': 'রাইডার হিসেবে যোগ দিন',
    'site.door.rider.body': 'মোটরসাইকেলে প্রতি কিমি ৳{motorbike}, সাইকেলে ৳{bicycle}। শিফট নিজের হাতে।',

    'cod.lock.title': 'নগদ হিসাব',
    'cod.lock.body':
      'আপনি {amount} নগদ সংগ্রহ করেছেন। অ্যাডমিন যাচাই না করা পর্যন্ত আন্ডাল আপনার পরবর্তী শিফট চালু করবে না।',

    'a11y.skipToContent': 'মূল অংশে যান',
    'a11y.cartCount': 'কার্টে {count}টি আইটেম',
    'a11y.legalNav': 'আইনি তথ্য',
  },
} as const;

const DHAKA_BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

/** Bengali numerals, for editorial copy only — prices stay in Latin digits. */
export function toBengaliDigits(value: string | number): string {
  return String(value).replace(/\d/g, (digit) => DHAKA_BN_DIGITS[Number(digit)] ?? digit);
}

/**
 * Translate a key, interpolating `{name}` placeholders.
 *
 * Throws on a missing key: a screen that renders "undefined" is a screen that
 * shipped a bug, and it is better for a test to fail than a customer to see it.
 */
export function t(locale: Locale, key: MessageKey, params: Record<string, string | number> = {}): string {
  const table = messages[locale] ?? messages[DEFAULT_LOCALE];
  const template = table[key];
  if (template === undefined) throw new Error(`missing message "${key}" for locale "${locale}"`);
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params[name];
    return value === undefined ? `{${name}}` : String(value);
  });
}

/** The key sets, for the completeness test and for tooling. */
export function messageKeys(locale: Locale): string[] {
  return Object.keys(messages[locale]).sort();
}

export { messages };
