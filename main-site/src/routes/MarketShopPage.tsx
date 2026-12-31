import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { MediaImage } from '@/components/media/MediaImage';
import {
  Clock,
  ArrowRight,
  MapPin,
  ShoppingBag,
  Star,
  Store,
  Info,
  MessageSquare,
  Truck,
  Navigation,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Seo } from '@/components/seo/Seo';
import { buildVendorStoreJsonLd } from '@/lib/seo/engine';
import { MarketNav } from '@/components/mk/customer/MarketNav';
import { ProductCard } from '@/components/mk/customer/ProductCard';
import { EmptyState, PageSkeleton } from '@/design-system';
import { useMyCart, useSetCartQty, useVendorPage } from '@/hooks/use-mk';
import { mkCopy } from '@/lib/mk/mk-copy';
import { formatHhMm, formatTaka, type DayKey, type Language } from '@/lib/mk/mk-logic';
import { ROUTES } from '@/lib/site';
import { ShopTypeIcon } from '@/components/mk/ShopTypeIcon';

export default function MarketShopPage() {
  const { slug = '' } = useParams();
  const { i18n } = useTranslation();
  const language: Language = i18n.language === 'en' ? 'en' : 'bn';
  const copy = mkCopy(language);
  const reduce = useReducedMotion() ?? false;
  const page = useVendorPage(slug);
  const cart = useMyCart();
  const setQty = useSetCartQty();
  const [category, setCategory] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const qtyByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart.data ?? []) map.set(line.product_id, line.qty);
    return map;
  }, [cart.data]);

  const shopLines = (cart.data ?? []).filter((line) => line.vendor_slug === slug);
  const shopCount = shopLines.reduce((sum, line) => sum + line.qty, 0);
  const shopTotal = shopLines.reduce((sum, line) => sum + line.line_total, 0);

  if (page.isLoading) return <PageSkeleton label={copy.loading} />;
  const data = page.data;
  if (!data) {
    return (
      <div className="fab-container max-w-3xl py-12">
        <EmptyState
          icon={<Store size={28} />}
          title={copy.buyer.marketTitle}
          description={copy.buyer.noShops}
          action={
            <Link className="font-semibold text-green-700" to={ROUTES.market}>
              {copy.buyer.marketTitle}
            </Link>
          }
        />
      </div>
    );
  }

  const products = data.products.filter((p) => category === null || p.category_id === category);
  const sched = data.vendor.schedule;
  const shopOpen = sched ? sched.is_open : true;
  const scheduleBadgeText = sched?.enabled
    ? shopOpen
      ? sched.closes_at
        ? copy.schedule.closesAtLabel(formatHhMm(sched.closes_at, language))
        : copy.schedule.openNow
      : sched.next_open
        ? copy.schedule.opensNextLabel(
            copy.schedule.days[String(sched.next_open.day) as DayKey] ?? '',
            formatHhMm(sched.next_open.start, language),
          )
        : copy.schedule.closedNow
    : null;
  const deliveryCfg = data.vendor.delivery;
  const deliveryFeeBadge =
    deliveryCfg?.fee_mode === 'per_km'
      ? copy.delivery.perKmBadge(formatTaka(deliveryCfg.per_km_rate_poisha ?? 2000, language))
      : deliveryCfg
        ? formatTaka(deliveryCfg.fee_poisha, language)
        : null;

  async function changeQty(productId: string, next: number): Promise<void> {
    if (!shopOpen && next > (qtyByProduct.get(productId) ?? 0)) {
      toast.error(copy.schedule.closedBanner);
      return;
    }
    setBusyId(productId);
    try {
      await setQty.mutateAsync({ productId, qty: next });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.errorGeneric);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="fab-container max-w-6xl space-y-6 pb-28 pt-6 sm:pt-8">
      <Seo
        title={data.vendor.name}
        description={data.vendor.description || copy.buyer.marketLead}
        path={`/marketplace/shop/${slug}`}
        {...(data.vendor.cover_url
          ? { image: data.vendor.cover_url }
          : data.vendor.logo_url
            ? { image: data.vendor.logo_url }
            : {})}
        breadcrumbs={[
          { name: 'Home', path: '/' },
          { name: 'Marketplace', path: '/marketplace' },
          { name: data.vendor.name, path: `/marketplace/shop/${slug}` },
        ]}
        jsonLd={[
          buildVendorStoreJsonLd({
            name: data.vendor.name,
            slug,
            ...(data.vendor.description ? { description: data.vendor.description } : {}),
            ...(data.vendor.cover_url || data.vendor.logo_url
              ? { image: data.vendor.cover_url || data.vendor.logo_url }
              : {}),
            ratingValue: data.rating,
            reviewCount: data.review_count,
          }),
        ]}
      />
      <MarketNav copy={copy} />

      {/* Foodpanda-style quick access to vendor details */}
      <div className="flex flex-wrap gap-2">
        <Link
          to={`/marketplace/vendor/${slug}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-sm font-medium text-text shadow-sm hover:bg-surface-2"
        >
          <Info size={14} aria-hidden />
          {language === 'bn' ? 'দোকানের তথ্য' : 'Shop info'} · {data.vendor.place_label}
        </Link>
        <Link
          to={`/marketplace/vendor/${slug}`}
          className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-on-primary shadow-sm hover:bg-primary-active"
        >
          <MessageSquare size={14} aria-hidden />
          {data.rating.toFixed(1)} · {data.review_count} {copy.buyer.reviews}
        </Link>
        <Link
          to={`/marketplace/vendor/${slug}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-sm font-medium text-text hover:bg-surface-2"
        >
          <Navigation size={14} aria-hidden />
          {language === 'bn' ? 'মানচিত্র' : 'Map & delivery'}
        </Link>
      </div>

      <header className="overflow-hidden rounded-3xl border border-border bg-surface shadow-sm">
        <div className="relative h-44 bg-gradient-to-br from-hero-from to-hero-via sm:h-60">
          {data.vendor.cover_url ? (
            <motion.img
              initial={reduce ? false : { scale: 1.06 }}
              animate={{ scale: 1 }}
              transition={{ duration: 1.2 }}
              src={data.vendor.cover_url}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : null}
        </div>
        <div className="flex flex-col gap-4 px-5 pb-6 sm:flex-row sm:items-end sm:gap-5">
          <div className="-mt-14 h-24 w-24 shrink-0 overflow-hidden rounded-2xl border-4 border-surface bg-surface-2 shadow-lg">
            {data.vendor.logo_url ? (
              <MediaImage
                src={data.vendor.logo_url}
                alt=""
                slotWidth={96}
                className="h-full w-full object-cover"
              />
            ) : (
              <Store className="m-6 text-muted" aria-hidden />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl font-bold text-text sm:text-3xl">
              {data.vendor.name}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <span className="inline-flex items-center gap-1">
                <ShopTypeIcon type={data.vendor.vendor_type} size={14} />
                {copy.typeLabels[data.vendor.vendor_type]}
              </span>
              <span className="inline-flex items-center gap-1">
                <MapPin size={14} aria-hidden />
                {data.vendor.place_label}
              </span>
              <span className="inline-flex items-center gap-1">
                <Star size={14} className="fill-rating text-rating" aria-hidden />
                {data.rating.toFixed(1)} · {data.review_count} {copy.buyer.reviews}
              </span>
            </p>
            {data.vendor.description ? (
              <p className="mt-2 max-w-2xl text-sm text-text">{data.vendor.description}</p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-medium">
              <span className="text-green-700">{copy.buyer.deliveryPromise}</span>
              {deliveryFeeBadge ? (
                <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-text">
                  {copy.buyer.deliveryFee}: {deliveryFeeBadge}
                </span>
              ) : null}
              {(deliveryCfg?.min_order_poisha ?? 0) > 0 ? (
                <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-text">
                  {copy.buyer.minOrder}: {formatTaka(deliveryCfg?.min_order_poisha ?? 0, language)}
                </span>
              ) : null}
              {scheduleBadgeText ? (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold ${
                    shopOpen ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger-text'
                  }`}
                >
                  <Clock size={12} aria-hidden />
                  {scheduleBadgeText}
                </span>
              ) : null}
              <Link
                to={`/marketplace/vendor/${slug}`}
                className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 font-semibold text-primary hover:bg-primary/15"
              >
                <Info size={12} aria-hidden />
                {language === 'bn' ? 'বিস্তারিত' : 'Details'}
                <ArrowRight size={12} aria-hidden />
              </Link>
            </div>
            {/* Compact vendor info preview — Foodpanda-style */}
            <div className="mt-3 grid gap-2 rounded-2xl bg-surface-2/60 p-3 sm:grid-cols-3">
              <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                <Truck size={12} aria-hidden />
                {deliveryCfg?.scope === 'all_bd'
                  ? copy.delivery.allArea
                  : deliveryCfg?.radius_km
                    ? `${deliveryCfg.radius_km} km delivery`
                    : '—'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                <Clock size={12} aria-hidden />
                {scheduleBadgeText ?? (language === 'bn' ? 'সময়সূচি দেখুন' : 'See schedule')}
              </span>
              <Link
                to={`/marketplace/vendor/${slug}`}
                className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
              >
                <Star size={12} className="fill-rating text-rating" aria-hidden />
                {data.rating.toFixed(1)} · {language === 'bn' ? 'রিভিউ দেখুন' : 'See reviews'}
              </Link>
            </div>
          </div>
        </div>
      </header>

      {!shopOpen ? (
        <div
          role="status"
          className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-medium text-danger-text"
        >
          {copy.schedule.closedBanner}
        </div>
      ) : null}

      <nav aria-label={copy.buyer.products} className="flex gap-2 overflow-x-auto pb-1">
        <CategoryChip
          label={copy.buyer.allTypes}
          selected={category === null}
          onClick={() => setCategory(null)}
        />
        {data.categories.map((c) => (
          <CategoryChip
            key={c.id}
            label={c.name}
            selected={category === c.id}
            onClick={() => setCategory(c.id)}
          />
        ))}
      </nav>

      {products.length === 0 ? (
        <EmptyState
          icon={<ShoppingBag size={28} />}
          title={copy.buyer.products}
          description={copy.buyer.noShops}
        />
      ) : null}

      <ul className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
        {products.map((product, i) => (
          <ProductCard
            key={product.id}
            product={product}
            language={language}
            copy={copy}
            index={i}
            inCart={qtyByProduct.get(product.id) ?? 0}
            busy={busyId === product.id}
            onChangeQty={(next) => void changeQty(product.id, next)}
          />
        ))}
      </ul>

      <AnimatePresence>
        {shopCount > 0 ? (
          <motion.div
            key="cartbar"
            initial={reduce ? false : { y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={reduce ? {} : { y: 80, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
            className="fixed inset-x-3 bottom-4 z-40 mx-auto flex max-w-xl items-center justify-between gap-3 rounded-2xl bg-primary px-4 py-3 text-on-primary shadow-2xl"
          >
            <div className="min-w-0">
              <p className="text-xs text-on-hero/80">
                {shopCount} × {copy.buyer.inCart}
              </p>
              <p className="font-bold tabular-nums">{formatTaka(shopTotal, language)}</p>
            </div>
            <Link
              to={ROUTES.marketCart}
              className="inline-flex items-center gap-2 rounded-xl bg-on-primary px-4 py-2 text-sm font-bold text-primary transition hover:opacity-90"
            >
              {copy.buyer.cartTitle} <ArrowRight size={16} aria-hidden />
            </Link>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function CategoryChip({
  label,
  selected,
  onClick,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`shrink-0 rounded-full border px-4 py-1.5 text-sm font-medium transition ${
        selected
          ? 'border-primary bg-primary text-on-primary'
          : 'border-border bg-surface hover:bg-surface-2'
      }`}
    >
      {label}
    </button>
  );
}
