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

    'auth.email': 'Email',
    'auth.password': 'Password',
    'auth.passwordHint': 'At least 6 characters.',
    'auth.passwordNewHint': 'At least 8 characters. Letters and numbers both.',
    'auth.or': 'or',
    'auth.newHere': 'New to Undal?',
    'auth.haveAccount': 'Already have an account?',
    'auth.createAccount': 'Create an account',
    'auth.signupHint': 'An email, a phone number and a password. No SMS code to wait for.',
    'auth.name': 'Your name',
    'auth.phone': 'Mobile number',
    'auth.phoneHint': 'We use this to call you about a delivery. Nothing is sent by SMS.',

    'auth.error.credentials': 'That email and password do not match an account.',
    'auth.error.exists': 'An account with this email already exists. Sign in instead.',
    'auth.error.weak': 'That password is too short. Use at least 8 characters.',
    'auth.error.tooMany': 'Too many attempts. Wait a minute and try again.',
    'auth.error.disabled': 'This account has been disabled. Contact support.',
    'auth.error.oauth': 'Sign-in with that provider is not configured yet.',
    'auth.error.name': 'Enter your name, at least two characters.',
    'auth.error.phone': 'Enter a Bangladeshi mobile number, for example 01712345678.',
    'onboarding.progress': 'Setup progress',
    'onboarding.location.title': 'Where should we deliver?',
    'onboarding.location.body': 'Share your location, or type your address. We use it to show kitchens that actually serve you.',
    'onboarding.location.address': 'Address',
    'onboarding.location.useGps': 'Use my current location',
    'onboarding.location.gpsHint': 'Turn on location in your browser if the button does nothing.',
    'onboarding.location.locating': 'Finding you…',
    'onboarding.location.gpsDone': 'Location found.',
    'onboarding.location.gpsDenied': 'We could not get your location. Type your address instead.',
    'onboarding.location.gpsUnsupported': 'This browser cannot share a location. Type your address instead.',
    'onboarding.location.available': 'We deliver here:',
    'onboarding.location.needPin': 'Set your location first, with the button above.',
    'onboarding.location.label': 'Save as',
    'onboarding.location.home': 'Home',
    'onboarding.location.work': 'Work',
    'onboarding.location.other': 'Other',
    'onboarding.location.skip': 'You can add more addresses later from your account.',
    'onboarding.location.default': 'default',
    'onboarding.location.gpsFailed': 'We could not get a location fix. Move somewhere with a clearer view of the sky, or type your address.',
    'account.title': 'Your account',
    'account.addresses': 'Your addresses',
    'account.noAddresses': 'No address saved yet. Add one so we know where to deliver.',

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

    'auth.email': 'ইমেইল',
    'auth.password': 'পাসওয়ার্ড',
    'auth.passwordHint': 'কমপক্ষে ৬টি অক্ষর।',
    'auth.passwordNewHint': 'কমপক্ষে ৮টি অক্ষর। অক্ষর ও সংখ্যা দুটোই থাকতে হবে।',
    'auth.or': 'অথবা',
    'auth.newHere': 'আন্ডালে নতুন?',
    'auth.haveAccount': 'আগেই অ্যাকাউন্ট আছে?',
    'auth.createAccount': 'অ্যাকাউন্ট খুলুন',
    'auth.signupHint': 'একটি ইমেইল, একটি ফোন নম্বর আর একটি পাসওয়ার্ড। এসএমএস কোডের জন্য অপেক্ষা নেই।',
    'auth.name': 'আপনার নাম',
    'auth.phone': 'মোবাইল নম্বর',
    'auth.phoneHint': 'ডেলিভারির সময় ফোন করতে ব্যবহার করি। এসএমএস পাঠানো হয় না।',

    'auth.error.credentials': 'এই ইমেইল ও পাসওয়ার্ড কোনো অ্যাকাউন্টের সঙ্গে মেলে না।',
    'auth.error.exists': 'এই ইমেইলে একটি অ্যাকাউন্ট আছে। সাইন ইন করুন।',
    'auth.error.weak': 'পাসওয়ার্ডটি ছোট। কমপক্ষে ৮টি অক্ষর দিন।',
    'auth.error.tooMany': 'অনেকবার চেষ্টা হয়েছে। এক মিনিট পর আবার চেষ্টা করুন।',
    'auth.error.disabled': 'এই অ্যাকাউন্ট বন্ধ করা হয়েছে। সহায়তায় যোগাযোগ করুন।',
    'auth.error.oauth': 'এই মাধ্যম দিয়ে সাইন ইন এখনো চালু হয়নি।',
    'auth.error.name': 'আপনার নাম লিখুন, কমপক্ষে দুই অক্ষর।',
    'auth.error.phone': 'বাংলাদেশি মোবাইল নম্বর লিখুন, যেমন 01712345678।',
    'onboarding.progress': 'সেটআপের অগ্রগতি',
    'onboarding.location.title': 'কোথায় পৌঁছে দেব?',
    'onboarding.location.body': 'আপনার লোকেশন দিন, অথবা ঠিকানা লিখুন। এর মাধ্যমে আপনার এলাকার কিচেন দেখানো হবে।',
    'onboarding.location.address': 'ঠিকানা',
    'onboarding.location.useGps': 'আমার বর্তমান লোকেশন ব্যবহার করুন',
    'onboarding.location.gpsHint': 'বোতাম কাজ না করলে ব্রাউজারে লোকেশন চালু করুন।',
    'onboarding.location.locating': 'আপনাকে খোঁজা হচ্ছে…',
    'onboarding.location.gpsDone': 'লোকেশন পাওয়া গেছে।',
    'onboarding.location.gpsDenied': 'লোকেশন পাওয়া যায়নি। ঠিকানা লিখুন।',
    'onboarding.location.gpsUnsupported': 'এই ব্রাউজার লোকেশন দিতে পারে না। ঠিকানা লিখুন।',
    'onboarding.location.available': 'আমরা এখানে ডেলিভারি করি:',
    'onboarding.location.needPin': 'আগে উপরের বোতাম দিয়ে লোকেশন দিন।',
    'onboarding.location.label': 'সংরক্ষণ করুন',
    'onboarding.location.home': 'বাড়ি',
    'onboarding.location.work': 'অফিস',
    'onboarding.location.other': 'অন্য',
    'onboarding.location.skip': 'পরে অ্যাকাউন্ট থেকে আরও ঠিকানা যোগ করতে পারবেন।',
    'onboarding.location.default': 'ডিফল্ট',
    'onboarding.location.gpsFailed': 'লোকেশন পাওয়া যায়নি। খোলা জায়গায় গিয়ে আবার চেষ্টা করুন, অথবা ঠিকানা লিখুন।',
    'account.title': 'আপনার অ্যাকাউন্ট',
    'account.addresses': 'আপনার ঠিকানা',
    'account.noAddresses': 'এখনো কোনো ঠিকানা নেই। ডেলিভারির জন্য একটি যোগ করুন।',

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
