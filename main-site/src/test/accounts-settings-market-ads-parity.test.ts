import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(process.cwd(), '..');
const readRepo = (rel: string) => readFileSync(resolve(repoRoot, rel), 'utf8');

describe('Response 8 — Accounts, 8 Settings Panels, Moderation, Marketplace & Ads parity', () => {
  it('closes all 9 remaining R8 web-only RPCs on Android', () => {
    const api = readRepo(
      'android-app/core/network/src/main/kotlin/bd/info/bsdc/app/core/network/BsdcPlatformApi.kt',
    );
    for (const rpc of [
      'next_username_change',
      'my_moderation_history',
      'my_moderation_case',
      'my_security_access',
    ]) {
      expect(api).toContain(`"${rpc}"`);
    }

    const ads = readRepo(
      'android-app/feature/market/src/main/kotlin/bd/info/bsdc/app/feature/market/AdsRepository.kt',
    );
    for (const rpc of [
      'ad_wallet_history',
      'campaign_creatives',
      'edit_campaign_creative',
      'campaign_daily',
      'request_ad_credits',
      'my_ad_credit_requests',
    ]) {
      expect(ads).toContain(`"${rpc}"`);
    }
  });

  it('implements Android HandleCard and all 8 Settings panels matching Web /settings/:panel', () => {
    const src = readRepo(
      'android-app/feature/news/src/main/kotlin/bd/info/bsdc/app/feature/news/SettingsHubScreen.kt',
    );
    expect(src).toContain('fun HandleCard(');
    expect(src).toContain('fun SettingsHubScreen(');
    expect(src).toContain('fun BsdcLegalInfoScreen(');
    for (const slug of [
      '"account"',
      '"appearance"',
      '"language"',
      '"notifications"',
      '"feed"',
      '"privacy"',
      '"security"',
      '"danger"',
    ]) {
      expect(src).toContain(slug);
    }
    expect(src).toContain('/api/auth/revoke-sessions');
  });

  it('replaces broken /moderation redirect with dedicated UserModeration & AccessRestricted routes', () => {
    const nav = readRepo(
      'android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcNavGraph.kt',
    );
    expect(nav).not.toContain('p.startsWith("/notifications") || p.startsWith("/moderation")');
    expect(nav).toContain('data class UserModeration(');
    expect(nav).toContain('data class AccessRestricted(');
    expect(nav).toContain('data class SettingsPanel(');
    expect(nav).toContain('data class LegalPage(');
  });

  it('wires direct Marketplace deep links for shop, vendor, product, and checkout', () => {
    const nav = readRepo(
      'android-app/app/src/main/kotlin/bd/info/bsdc/app/ui/BsdcNavGraph.kt',
    );
    for (const route of [
      'data class MarketShop(',
      'data class MarketVendor(',
      'data class MarketProduct(',
      'data class MarketCheckout(',
    ]) {
      expect(nav).toContain(route);
    }
    expect(nav).toContain('/marketplace/shop/');
    expect(nav).toContain('/marketplace/vendor/');
    expect(nav).toContain('/marketplace/product/');
    expect(nav).toContain('/marketplace/checkout/');
  });

  it('syncs mk_wishlist and mk_recently_viewed on both Web & Android and wipes local cache on logout', () => {
    const webWishlist = readRepo('main-site/src/lib/mk/wishlist-repository.ts');
    const auth = readRepo('main-site/src/lib/auth/auth-service.ts');
    const androidMk = readRepo(
      'android-app/feature/market/src/main/kotlin/bd/info/bsdc/app/feature/market/MkRepository.kt',
    );
    expect(webWishlist).toContain("'mk_wishlist'");
    expect(webWishlist).toContain("'mk_recently_viewed'");
    expect(auth).toContain('clearLocalMarketplaceMemory');
    expect(androidMk).toContain('table = "mk_wishlist"');
    expect(androidMk).toContain('table = "mk_recently_viewed"');
  });

  it('includes daily performance charts on Web & Android and explicit Play Store B2B ad billing disclosure', () => {
    const webAds = readRepo('main-site/src/routes/AdsPage.tsx');
    const androidSheets = readRepo(
      'android-app/feature/market/src/main/kotlin/bd/info/bsdc/app/feature/market/AdsEnterpriseSheets.kt',
    );
    expect(webAds).toContain('CampaignDailyChart');
    expect(androidSheets).toContain('AdWalletLedgerSheet');
    expect(androidSheets).toContain('AdCreditTopUpSheet');
    expect(androidSheets).toContain('CampaignDetailAnalyticsSheet');
    expect(androidSheets).toContain('Off-app business ad billing notice');
  });
});
