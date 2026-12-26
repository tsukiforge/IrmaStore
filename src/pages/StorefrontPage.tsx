import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, ExternalLink, Instagram, MessageCircle, ShieldCheck, X } from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  auth,
  checkIsUserAdmin,
  db,
  requestNotificationPermission,
  showBrowserNotification,
  supportsBrowserNotifications,
} from '../lib/firebase';
import {
  AnnouncementRecord,
  BRAND_NAME,
  DEFAULT_PRICE_PER_ROBUX,
  DEFAULT_STORE_SETTINGS,
  FLASH_SALE_DOC_ID,
  Product,
  PromoRecord,
  ROBUX_TIERS,
  StoreSettings,
} from '../types/store';
import { formatIDR, formatMYR, formatWhatsappForUrl } from '../utils/format';
import {
  formatFlashSaleEndText,
  getActiveFlashSaleForPackage,
  getNextFlashSaleBoundaryMs,
} from '../utils/promo';
import { Navbar } from '../components/Navbar';
import { INSTAGRAM_URL } from '../config/site';
import { usePageMeta } from '../hooks/usePageMeta';
import { useFlashSaleNotifications } from '../hooks/useFlashSaleNotifications';
import { useLanguage } from '../i18n/LanguageContext';
import { buildOperatingHoursLabel } from '../utils/operationalHours';
import { subscribeCurrentDeviceToWebPush } from '../utils/webPushClient';
import { readSavedOrders } from '../utils/orderExpiry';

const HERO_IMAGE = '/images/hero_armettstore.webp';
const HERO_IMAGE_640 = '/images/hero_armettstore_640.webp';
const COMMUNITY_IMAGE = '/images/community_banner.webp';
const PACK_IMAGE = '/images/robux_showcase_lavender.webp';

const SEEN_STORAGE_KEY = 'irmastore_seen_announcements';

type PriceFilter = 'all' | 'small' | 'mid' | 'large' | 'xlarge' | 'malaysia';

function readSeenIds(): string[] {
  try {
    const raw = localStorage.getItem(SEEN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function StorefrontPage() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  usePageMeta({
    title: isEn
      ? 'ArmettStore — Buy Robux via Username & QRIS'
      : 'ArmettStore — Beli Robux via Username & QRIS',
  });
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [priceFilter, setPriceFilter] = useState<PriceFilter>('all');
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [seenIds, setSeenIds] = useState<string[]>(() => readSeenIds());
  const [notifPerm, setNotifPerm] = useState<string>(
    supportsBrowserNotifications() ? Notification.permission : 'unsupported'
  );

  const navigate = useNavigate();

  // Custom Robux calculator state
  const [customRobuxInput, setCustomRobuxInput] = useState('100');

  const [lastOrderId, setLastOrderId] = useState('');
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [communityImgFailed, setCommunityImgFailed] = useState(false);
  const [packImgFailed, setPackImgFailed] = useState(false);

  const [liveToast, setLiveToast] = useState<AnnouncementRecord | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const annInitialLoadedRef = useRef(false);
  const recentNotifRef = useRef<Map<string, number>>(new Map());
  const [flashSale, setFlashSale] = useState<PromoRecord | null>(null);
  const [flashNowMs, setFlashNowMs] = useState(() => Date.now());
  const isMalaysiaView = priceFilter === 'malaysia';

  const ratePerRobux = settings.pricePerRobux || DEFAULT_PRICE_PER_ROBUX;
  const customRobuxAmount = Math.max(10, Math.min(100000, Math.floor(Number(customRobuxInput) || 0)));
  const customPrice = customRobuxAmount * ratePerRobux;
  const customFlashSale = getActiveFlashSaleForPackage(
    flashSale,
    customRobuxAmount,
    customPrice,
    flashNowMs
  );
  const customDisplayPrice = customFlashSale ? customFlashSale.finalPrice : customPrice;

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        setIsAdmin(false);
        return;
      }
      const adminOk = await checkIsUserAdmin(currentUser);
      setIsAdmin(adminOk);
    });
    return unsubAuth;
  }, []);

  useEffect(() => {
    const saved = readSavedOrders();
    if (saved.length > 0) {
      setLastOrderId(saved[0].orderId);
    }

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'store'),
      (snap) => {
        if (snap.exists()) {
          setSettings({ ...DEFAULT_STORE_SETTINGS, ...(snap.data() as Partial<StoreSettings>) });
        }
      },
      () => {}
    );

    const productsQuery = query(
      collection(db, 'products'),
      orderBy('sortOrder', 'asc'),
      limit(60)
    );
    const unsubProducts = onSnapshot(
      productsQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as Product)
          .filter((p) => p.isActive);
        setProducts(list);
        setProductsLoading(false);
      },
      () => {
        setProductsLoading(false);
      }
    );

    const announcementsQuery = query(
      collection(db, 'announcements'),
      where('isActive', '==', true),
      limit(20)
    );
    const unsubAnnouncements = onSnapshot(
      announcementsQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as AnnouncementRecord)
          .sort((a, b) => {
            const ta =
              typeof a.createdAt === 'object' && a.createdAt && 'toMillis' in a.createdAt
                ? (a.createdAt as { toMillis: () => number }).toMillis()
                : 0;
            const tb =
              typeof b.createdAt === 'object' && b.createdAt && 'toMillis' in b.createdAt
                ? (b.createdAt as { toMillis: () => number }).toMillis()
                : 0;
            return tb - ta;
          });

        // Push live in-app toast + browser/PWA notification when admin publishes a new announcement
        if (annInitialLoadedRef.current) {
          const added = snap.docChanges().filter((c) => c.type === 'added');
          if (added.length > 0) {
            const latest = { id: added[0].doc.id, ...added[0].doc.data() } as AnnouncementRecord;
            const dedupKey = `${latest.title}|${latest.message}`;
            const nowMs = Date.now();
            const lastShown = recentNotifRef.current.get(dedupKey) || 0;
            if (nowMs - lastShown > 60_000) {
              recentNotifRef.current.set(dedupKey, nowMs);
              setLiveToast(latest);
              void showBrowserNotification(latest.title, latest.message, {
                url: '/',
                tag: `announcement-${latest.id}`,
                playSound: true,
              });
            }
          }
        }
        annInitialLoadedRef.current = true;
        setAnnouncements(list);
      },
      () => {
        setAnnouncements([]);
      }
    );

    const unsubFlashSale = onSnapshot(
      doc(db, 'promos', FLASH_SALE_DOC_ID),
      (snap) => {
        if (!snap.exists()) {
          setFlashSale(null);
          return;
        }
        setFlashSale({
          id: snap.id,
          ...snap.data({ serverTimestamps: 'estimate' }),
        } as PromoRecord);
        setFlashNowMs(Date.now());
      },
      () => {
        setFlashSale(null);
      }
    );

    return () => {
      unsubSettings();
      unsubProducts();
      unsubAnnouncements();
      unsubFlashSale();
    };
  }, []);

  useEffect(() => {
    const boundaryMs = getNextFlashSaleBoundaryMs(flashSale, flashNowMs);
    if (boundaryMs === null) return;
    const remaining = boundaryMs - Date.now();
    if (remaining <= 0) {
      setFlashNowMs(Date.now());
      return;
    }
    const timer = window.setTimeout(
      () => setFlashNowMs(Date.now()),
      Math.min(remaining + 250, 2_147_483_647)
    );
    const onFocus = () => setFlashNowMs(Date.now());
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [flashSale?.isActive, flashSale?.autoApply, flashSale?.startsAt, flashSale?.endsAt, flashNowMs]);

  const unreadCount = useMemo(
    () => announcements.filter((a) => !seenIds.includes(a.id)).length,
    [announcements, seenIds]
  );

  const handleMarkAllRead = () => {
    const allIds = announcements.map((a) => a.id);
    setSeenIds(allIds);
    try {
      localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(allIds));
    } catch {
      // Ignore storage quota errors
    }
  };

  useEffect(() => {
    if (notifPerm === 'granted') {
      void subscribeCurrentDeviceToWebPush();
    }
  }, [notifPerm]);

  useFlashSaleNotifications({
    flashSale,
    scope: 'client',
    lang,
    onEvent: (payload) => {
      recentNotifRef.current.set(`${payload.title}|${payload.message}`, Date.now());
      setLiveToast({
        id: payload.tag,
        title: payload.title,
        message: payload.message,
        isActive: true,
      });
    },
  });

  const handleEnableNotifications = async () => {
    const res = await requestNotificationPermission();
    setNotifPerm(res);
    if (res === 'granted') {
      void subscribeCurrentDeviceToWebPush();
      await showBrowserNotification(
        isEn ? 'ArmettStore Notifications Enabled' : 'Notifikasi ArmettStore Aktif',
        isEn
          ? 'You will receive promo & Flash Sale alerts directly on your device.'
          : 'Kamu akan menerima info promo & Diskon Cepat langsung di perangkatmu.',
        { url: '/', playSound: true }
      );
    }
  };

  // Merge live Firestore products with complete 10R-2000R catalog computed from live ratePerRobux
  const catalogProducts = useMemo(() => {
    const byRobux = new Map<number, Product>();
    const extras: Product[] = [];

    products.forEach((p) => {
      if (ROBUX_TIERS.includes(p.robux)) {
        byRobux.set(p.robux, p);
      } else if (p.isActive) {
        extras.push(p);
      }
    });

    const merged: Product[] = [];
    ROBUX_TIERS.forEach((robux, idx) => {
      const override = byRobux.get(robux);
      if (override) {
        if (override.isActive) merged.push(override);
      } else {
        merged.push({
          id: 'custom-robux',
          name: `${robux} Robux`,
          robux,
          price: robux * ratePerRobux,
          description: isEn
            ? `Auto-calculated at ${formatIDR(ratePerRobux)}/Robux via Username.`
            : `Harga otomatis ${formatIDR(ratePerRobux)}/Robux via Username.`,
          isActive: true,
          sortOrder: idx + 1,
        });
      }
    });

    return [...merged, ...extras].sort((a, b) => a.robux - b.robux);
  }, [products, ratePerRobux, isEn]);

  const filteredProducts = useMemo(() => {
    return catalogProducts.filter((p) => {
      if (priceFilter === 'small') return p.robux <= 100;
      if (priceFilter === 'mid') return p.robux >= 150 && p.robux <= 500;
      if (priceFilter === 'large') return p.robux >= 550 && p.robux <= 1000;
      if (priceFilter === 'xlarge') return p.robux >= 1100;
      // 'all' and 'malaysia' show the full 10R-2000R catalog
      return true;
    });
  }, [catalogProducts, priceFilter]);

  const handleOpenTracker = () => {
    const saved = readSavedOrders();
    const savedOrder = saved.length > 0 ? saved[0].orderId : '';
    if (savedOrder) {
      navigate(`/pesanan/${encodeURIComponent(savedOrder)}`);
    } else {
      setLastOrderId('');
      navigate('/pesanan');
    }
  };

  const handleOrderCustomRobux = () => {
    if (customRobuxAmount < 10) return;
    navigate(`/order/custom?robux=${customRobuxAmount}`);
  };

  const midmanLines = settings.midmanFeeInfo
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const bannerText = !settings.isOpen
    ? isEn
      ? 'The store is temporarily closed. New orders will reopen during operating hours.'
      : 'Toko sedang tutup sementara. Pesanan baru akan dibuka kembali pada jam operasional.'
    : settings.storeAnnouncement.trim();

  const operatingHoursDisplay =
    isEn &&
    (!settings.operatingHours || settings.operatingHours.toLowerCase().includes('setiap hari'))
      ? buildOperatingHoursLabel(settings.openHour, settings.closeHour, 'en')
      : settings.operatingHours;

  return (
    <div className="min-h-screen bg-[#FAF9FC] text-[#221B30] flex flex-col overflow-x-clip">
      {/* Slim optional announcement bar */}
      {bannerText && !bannerDismissed && (
        <div className="bg-[#EDE7F8] border-b border-[#E0D4F2] px-4 sm:px-5 py-2 text-xs text-[#403652]">
          <div className="max-w-[1200px] mx-auto flex items-center justify-between gap-3">
            <p className="truncate min-w-0">{bannerText}</p>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              aria-label={isEn ? 'Dismiss announcement' : 'Tutup pengumuman'}
              className="text-[#625874] hover:text-[#221B30] shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <Navbar
        onOpenTracker={handleOpenTracker}
        announcements={announcements}
        unreadCount={unreadCount}
        notifPermission={notifPerm}
        onEnableNotifications={handleEnableNotifications}
        onMarkAllRead={handleMarkAllRead}
        isAdmin={isAdmin}
      />

      <main className="flex-1">
        {/* Hero Section */}
        <section
          id="home"
          className="max-w-[1200px] mx-auto px-5 sm:px-8 pt-12 pb-14 sm:pt-20 sm:pb-20"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-medium text-[#7C5CBF] mb-4">
                {isEn
                  ? `Robux Top-up via Username · ${settings.isOpen ? 'Store Open' : 'Store Closed'}`
                  : `Top-up Robux via Username · ${settings.isOpen ? 'Toko Buka' : 'Toko Tutup'}`}
              </p>
              <h1
                className="hero-title-mono text-[#221B30] leading-[1.12] text-balance"
                style={{ fontSize: 'clamp(2.1rem, 4vw, 3.25rem)' }}
              >
                {isEn
                  ? 'ArmettStore — Buy Cheap Robux via Username'
                  : 'ArmettStore — Beli Robux Murah via Username'}
              </h1>
              <p className="mt-5 text-base sm:text-lg text-[#625874] leading-relaxed max-w-xl">
                {isEn
                  ? 'Top up affordable Robux via username with live Roblox profile checks straight from official servers. Pick a Robux package, order through the site for automatic tracking, or chat with our admin on WhatsApp.'
                  : 'Top up Robux murah via username dengan cek profil Roblox langsung dari server resmi. Pilih paket Robux, pesan lewat website agar tercatat otomatis, atau chat admin di WhatsApp.'}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <a
                  href="#harga"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] transition-colors whitespace-nowrap shrink-0"
                >
                  {isEn ? 'Browse Robux Packages' : 'Pilih Paket Robux'}
                  <ArrowRight className="w-4 h-4" />
                </a>
                <a
                  href="#custom"
                  className="inline-flex items-center justify-center px-4 py-3 text-sm font-medium text-[#403652] hover:text-[#7C5CBF] transition-colors whitespace-nowrap shrink-0"
                >
                  {isEn ? 'Calculate Custom Robux' : 'Hitung Custom Robux'}
                </a>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[220px] sm:min-h-[340px] aspect-[16/9] lg:aspect-auto rounded-2xl overflow-hidden bg-[#F3EFFA] border border-[#E8DFF5]">
                {!heroImgFailed ? (
                  <img
                    src={HERO_IMAGE}
                    srcSet={`${HERO_IMAGE_640} 640w, ${HERO_IMAGE} 1000w`}
                    sizes="(max-width: 1024px) 100vw, 560px"
                    width={1000}
                    height={563}
                    fetchPriority="high"
                    decoding="async"
                    alt={
                      isEn
                        ? 'Lavender-themed illustration of gift boxes, shopping bags, and Robux coins by ArmettStore'
                        : 'Ilustrasi kotak hadiah, tas belanja, dan koin Robux ArmettStore bernuansa lavender'
                    }
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover object-[72%_center]"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-10 text-center bg-gradient-to-br from-[#F3EFFA] to-[#E8DFF5]">
                    <p className="font-display text-2xl font-bold text-[#543991]">ArmettStore</p>
                    <p className="text-sm text-[#625874] mt-2">Robux via Username</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Custom Robux Calculator */}
        <section id="custom" className="max-w-[1200px] mx-auto px-5 sm:px-8 pb-14">
          <div className="bg-white border border-[#E8DFF5] rounded-2xl p-4 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-center">
            <div className="lg:col-span-6 space-y-3 min-w-0">
              <p className="text-sm font-medium text-[#7C5CBF]">
                {isEn ? 'Custom Robux Calculator' : 'Kalkulator Custom Robux'}
              </p>
              <h2 className="font-display text-2xl font-bold text-[#221B30] tracking-tight">
                {isEn
                  ? 'Need a custom amount? Calculate it automatically here.'
                  : 'Mau beli jumlah bebas? Hitung otomatis di sini.'}
              </h2>
              <p className="text-sm text-[#625874] leading-relaxed">
                {isEn ? 'Current rate ' : 'Tarif saat ini '}
                <span className="font-mono font-semibold text-[#221B30] tabular-nums">
                  {formatIDR(ratePerRobux)}
                </span>{' '}
                {isEn ? 'per 1 Robux (example: 10R = ' : 'per 1 Robux (contoh: 10R = '}
                {formatIDR(10 * ratePerRobux)}, 100R = {formatIDR(100 * ratePerRobux)}, 1000R ={' '}
                {formatIDR(1000 * ratePerRobux)}).
              </p>

              <div className="flex flex-wrap gap-2 pt-1">
                {[10, 50, 100, 250, 500, 1000, 2000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setCustomRobuxInput(String(amt))}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium transition-colors cursor-pointer tabular-nums ${
                      Number(customRobuxInput) === amt
                        ? 'bg-[#7C5CBF] text-white'
                        : 'bg-[#F3EFFA] text-[#403652] hover:bg-[#E8DFF5]'
                    }`}
                  >
                    {amt}R
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6 bg-[#FAF9FC] border border-[#E8DFF5] rounded-xl p-5 sm:p-6 space-y-4">
              <div>
                <label
                  htmlFor="custom-robux-input"
                  className="block text-xs font-medium text-[#403652] mb-1.5"
                >
                  {isEn ? 'Robux Amount (minimum 10R)' : 'Jumlah Robux (minimal 10R)'}
                </label>
                <input
                  id="custom-robux-input"
                  type="number"
                  min={10}
                  max={100000}
                  step={10}
                  value={customRobuxInput}
                  onChange={(e) => setCustomRobuxInput(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border border-[#E8DFF5] bg-white text-base font-mono font-semibold text-[#221B30] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF] tabular-nums"
                />
              </div>

              <div className="flex flex-wrap items-baseline justify-between gap-2 pt-2 border-t border-[#E8DFF5]">
                <div className="space-y-0.5">
                  <span className="text-sm text-[#625874] block">
                    {isEn ? 'Estimated Total' : 'Estimasi Total'}
                  </span>
                  {customFlashSale && (
                    <span className="font-accent-mono inline-flex items-center text-[11px] font-semibold text-[#166534] bg-[#DCFCE7] px-2 py-0.5 rounded-md">
                      {isEn
                        ? `${customFlashSale.promo.discountValue}% Off`
                        : `Diskon ${customFlashSale.promo.discountValue}%`}
                    </span>
                  )}
                </div>
                <div className="text-right min-w-0">
                  {customFlashSale && (
                    <span className="font-accent-mono text-xs text-[#6E6482] line-through block">
                      {isMalaysiaView ? formatMYR(customPrice) : formatIDR(customPrice)}
                    </span>
                  )}
                  <span className="font-accent-mono text-xl sm:text-2xl font-bold text-[#7C5CBF] block">
                    {isMalaysiaView ? formatMYR(customDisplayPrice) : formatIDR(customDisplayPrice)}
                  </span>
                  <span className="text-[11px] font-accent-mono text-[#6E6482] block">
                    {isMalaysiaView
                      ? `≈ ${formatIDR(customDisplayPrice)} (IDR)`
                      : `≈ ${formatMYR(customDisplayPrice)} (MYR)`}
                  </span>
                  {customFlashSale && (
                    <span className="font-accent-mono text-[11px] text-[#625874] block mt-0.5">
                      {formatFlashSaleEndText(
                        customFlashSale.promo.endsAt,
                        new Date(flashNowMs),
                        lang
                      )}
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                disabled={Number(customRobuxInput) < 10}
                onClick={handleOrderCustomRobux}
                className="w-full py-3 px-5 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {isEn
                  ? `Order Custom ${customRobuxAmount.toLocaleString('en-US')} Robux`
                  : `Pesan Custom ${customRobuxAmount.toLocaleString('id-ID')} Robux`}
              </button>
            </div>
          </div>
        </section>

        {/* Robux Price List (100% live from Firestore) */}
        <section id="harga" className="max-w-[1200px] mx-auto px-5 sm:px-8 py-10 sm:py-16">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
            <div>
              <p className="text-sm font-medium text-[#7C5CBF] mb-2">
                {isEn ? 'Price List' : 'Daftar Harga'}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#221B30] tracking-tight">
                {isEn ? 'Robux Price List via Username' : 'Pricelist Robux via Username'}
              </h2>
            </div>

            {catalogProducts.length > 0 && (
              <div className="flex items-center gap-1 p-1 bg-[#F3EFFA] rounded-lg overflow-x-auto max-w-full">
                {(
                  [
                    { id: 'all', label: isEn ? 'All' : 'Semua' },
                    { id: 'small', label: '10–100R' },
                    { id: 'mid', label: '150–500R' },
                    { id: 'large', label: '550–1000R' },
                    { id: 'xlarge', label: '1100–2000R' },
                    { id: 'malaysia', label: 'Malaysia (MYR)' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPriceFilter(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      priceFilter === tab.id
                        ? 'bg-white text-[#221B30] shadow-xs'
                        : 'text-[#625874] hover:text-[#221B30]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {isMalaysiaView && (
            <div className="mb-6 rounded-xl bg-[#F3EFFA] border border-[#E8DFF5] px-4 py-3 text-xs text-[#403652]">
              {isEn ? (
                <>
                  <strong className="text-[#221B30]">Malaysia (MYR) Category:</strong> Prices are
                  shown in Malaysian Ringgit as a reference estimate (checkout still settles using
                  the exact IDR amount listed).
                </>
              ) : (
                <>
                  <strong className="text-[#221B30]">Kategori Malaysia (MYR):</strong> Harga
                  ditampilkan dalam Ringgit Malaysia sebagai estimasi referensi (pembayaran tetap
                  mengikuti nominal IDR yang tertera).
                </>
              )}
            </div>
          )}

          {productsLoading && catalogProducts.length === 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-44 rounded-2xl bg-white border border-[#E8DFF5] animate-pulse p-5"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
              {filteredProducts.map((product, idx) => {
                const packFlash = getActiveFlashSaleForPackage(
                  flashSale,
                  product.robux,
                  product.price,
                  flashNowMs
                );
                const displayPrice = packFlash ? packFlash.finalPrice : product.price;
                return (
                  <article
                    key={`${product.id}-${product.robux}-${idx}`}
                    className="group bg-white rounded-2xl border border-[#E8DFF5] overflow-hidden flex flex-col min-w-0 transition-transform duration-200 hover:-translate-y-0.5"
                  >
                    <div className="relative aspect-[16/9] bg-[#F3EFFA] overflow-hidden">
                      {!packImgFailed ? (
                        <img
                          src={PACK_IMAGE}
                          alt={product.name}
                          width={560}
                          height={313}
                          loading="lazy"
                          decoding="async"
                          onError={() => setPackImgFailed(true)}
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#F3EFFA] to-[#E8DFF5]">
                          <span className="font-accent-mono text-base font-bold text-[#543991]">
                            {product.robux}R
                          </span>
                        </div>
                      )}
                      {packFlash && (
                        <span className="font-accent-mono absolute top-2 left-2 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#DCFCE7] text-[#166534]">
                          {isEn
                            ? `${packFlash.promo.discountValue}% Off`
                            : `Diskon ${packFlash.promo.discountValue}%`}
                        </span>
                      )}
                    </div>

                    <div className="p-3.5 sm:p-4 flex flex-col flex-1 min-w-0">
                      <h3 className="font-accent-mono text-base sm:text-lg font-bold text-[#221B30]">
                        {product.robux}R
                      </h3>
                      {packFlash && (
                        <p className="font-accent-mono text-xs text-[#6E6482] line-through mt-0.5">
                          {isMalaysiaView ? formatMYR(product.price) : formatIDR(product.price)}
                        </p>
                      )}
                      <p className="font-accent-mono text-sm font-semibold text-[#7C5CBF] mt-0.5">
                        {isMalaysiaView ? formatMYR(displayPrice) : formatIDR(displayPrice)}
                      </p>
                      <p className="font-accent-mono text-[11px] text-[#6E6482]">
                        {isMalaysiaView
                          ? `(${formatIDR(displayPrice)})`
                          : `≈ ${formatMYR(displayPrice)}`}
                      </p>
                      {packFlash && (
                        <p className="font-accent-mono text-[11px] text-[#625874] mt-1 leading-snug">
                          {formatFlashSaleEndText(
                            packFlash.promo.endsAt,
                            new Date(flashNowMs),
                            lang
                          )}
                        </p>
                      )}
                      <Link
                        to={
                          product.id === 'custom-robux'
                            ? `/order/custom?robux=${product.robux}`
                            : `/order/${encodeURIComponent(product.id)}`
                        }
                        className="mt-auto pt-4 w-full"
                      >
                        <span className="block w-full text-center py-2 px-3 rounded-lg bg-[#F3EFFA] text-[#543991] text-xs font-semibold hover:bg-[#7C5CBF] hover:text-white transition-colors">
                          {isEn ? 'Order' : 'Pesan'}
                        </span>
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* How To Order */}
        <section id="cara-order" className="bg-white border-y border-[#E8DFF5]">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 py-16 sm:py-20">
            <div className="max-w-xl mb-12">
              <p className="text-sm font-medium text-[#7C5CBF] mb-2">
                {isEn ? 'How to Order' : 'Cara Pemesanan'}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#221B30] tracking-tight">
                {isEn
                  ? 'Four simple steps until your Robux arrives.'
                  : 'Empat langkah sederhana sampai Robux diterima.'}
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
              {(isEn
                ? [
                    {
                      num: '01',
                      title: 'Choose Package / Custom',
                      desc: 'Pick from the 10R–2000R price list or enter any custom amount you need.',
                    },
                    {
                      num: '02',
                      title: 'Verify Roblox Profile',
                      desc: 'Your avatar and Display Name load directly from official Roblox servers.',
                    },
                    {
                      num: '03',
                      title: 'Confirm via WhatsApp',
                      desc: 'Order through our website form or chat directly with admin on WhatsApp.',
                    },
                    {
                      num: '04',
                      title: 'Track Your Status',
                      desc: 'Monitor your order progress in real time with the Track Order button.',
                    },
                  ]
                : [
                    {
                      num: '01',
                      title: 'Pilih Paket / Custom',
                      desc: 'Pilih dari pricelist 10R–2000R atau masukkan jumlah custom sesuai kebutuhan.',
                    },
                    {
                      num: '02',
                      title: 'Cek Profil Roblox',
                      desc: 'Foto avatar dan Display Name muncul langsung dari server resmi Roblox.',
                    },
                    {
                      num: '03',
                      title: 'Kirim via WhatsApp',
                      desc: 'Bebas order lewat form sistem atau langsung chat admin di WhatsApp.',
                    },
                    {
                      num: '04',
                      title: 'Pantau Status',
                      desc: 'Cek perkembangan pesanan secara real-time lewat tombol Cek Pesanan.',
                    },
                  ]
              ).map((step) => (
                <div key={step.num} className="pt-5 border-t border-[#E8DFF5]">
                  <p className="font-mono text-sm font-medium text-[#7C5CBF] mb-3">{step.num}</p>
                  <h3 className="font-display text-lg font-semibold text-[#221B30] mb-2">
                    {step.title}
                  </h3>
                  <p className="text-sm text-[#625874] leading-relaxed">{step.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Midman Fee */}
        <section id="midman" className="max-w-[1200px] mx-auto px-5 sm:px-8 py-16 sm:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5">
              <div className="inline-flex items-center gap-2 text-sm font-medium text-[#7C5CBF] mb-2">
                <ShieldCheck className="w-4 h-4" />
                Midman Fee
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#221B30] tracking-tight">
                {isEn
                  ? 'Safer player-to-player trades with a trusted middleman.'
                  : 'Transaksi antar pemain lebih tenang dengan perantara.'}
              </h2>
              <p className="mt-4 text-sm text-[#625874] leading-relaxed">
                {isEn
                  ? 'Midman service fees are managed transparently by ArmettStore admins and may be updated anytime via the store panel.'
                  : 'Biaya layanan Midman dikelola transparan oleh admin ArmettStore dan dapat disesuaikan sewaktu-waktu melalui panel toko.'}
              </p>
            </div>

            <div className="lg:col-span-7">
              <div className="bg-white rounded-2xl border border-[#E8DFF5] divide-y divide-[#E8DFF5]">
                {midmanLines.map((line, idx) => (
                  <div
                    key={idx}
                    className="px-6 py-4 text-sm text-[#221B30] flex items-center justify-between gap-4 tabular-nums"
                  >
                    <span>{line}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Community */}
        <section id="komunitas" className="max-w-[1200px] mx-auto px-5 sm:px-8 pb-16 sm:pb-24">
          <div className="bg-white rounded-2xl border border-[#E8DFF5] overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
            <div className="lg:col-span-7 min-h-[240px]">
              {!communityImgFailed ? (
                <img
                  src={COMMUNITY_IMAGE}
                  width={960}
                  height={536}
                  loading="lazy"
                  decoding="async"
                  alt={
                    isEn
                      ? 'ArmettStore community in a lavender gaming desk setup'
                      : 'Komunitas ArmettStore dalam suasana meja gaming lavender'
                  }
                  onError={() => setCommunityImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full min-h-[240px] bg-gradient-to-br from-[#F3EFFA] to-[#E8DFF5] flex items-center justify-center">
                  <span className="font-display text-xl font-bold text-[#543991]">
                    {isEn ? 'WhatsApp Community' : 'Komunitas WhatsApp'}
                  </span>
                </div>
              )}
            </div>
            <div className="lg:col-span-5 p-8 sm:p-10 flex flex-col justify-center">
              <p className="text-sm font-medium text-[#7C5CBF] mb-2">
                {isEn ? 'Community & Promos' : 'Komunitas & Promo'}
              </p>
              <h2 className="font-display text-2xl font-bold text-[#221B30] tracking-tight">
                {isEn
                  ? 'Join our WhatsApp group & follow us on Instagram'
                  : 'Gabung grup WhatsApp & follow Instagram kami'}
              </h2>
              <p className="mt-3 text-sm text-[#625874] leading-relaxed">
                {isEn ? 'Get restock news, price updates, and the latest promo codes at ' : 'Dapatkan info restock, update harga, dan kode promo terbaru di '}
                <a
                  href={INSTAGRAM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[#7C5CBF] hover:underline"
                >
                  @armettstore
                </a>{' '}
                {isEn
                  ? 'or tap the notification bell on this website for direct promo alerts from admin.'
                  : 'atau cek ikon lonceng notifikasi di website untuk info promo langsung dari admin.'}
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <a
                  href={settings.whatsappGroupUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] transition-colors whitespace-nowrap"
                >
                  {isEn ? 'Join WhatsApp Group' : 'Masuk Grup WhatsApp'}
                  <ExternalLink className="w-4 h-4" />
                </a>
                <a
                  href={INSTAGRAM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-[#403652] text-sm font-medium hover:bg-[#F3EFFA] hover:text-[#221B30] transition-colors whitespace-nowrap"
                >
                  <Instagram className="w-4 h-4 text-[#7C5CBF]" />
                  Follow @armettstore
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Visible FAQ Section (factual only, no JSON-LD Product/Review/rating) */}
        <section id="faq" className="max-w-[1200px] mx-auto px-5 sm:px-8 pb-16 sm:pb-20">
          <div className="max-w-xl mb-8">
            <p className="text-sm font-medium text-[#7C5CBF] mb-2">
              {isEn ? 'Frequently Asked Questions' : 'Pertanyaan Umum'}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#221B30] tracking-tight">
              {isEn ? 'FAQ about ordering & Robux delivery' : 'FAQ seputar order & proses Robux'}
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
            {(isEn
              ? [
                  {
                    q: 'How do I order Robux at ArmettStore?',
                    a: 'Pick a 10R–2000R package or enter a custom amount, then fill in your Roblox username and WhatsApp number on the order page. Make sure the Roblox profile shown matches your account before submitting.',
                  },
                  {
                    q: 'How do I pay and confirm my order?',
                    a: 'Once your order is recorded with a unique Order ID, pay via QRIS as instructed by the admin, then send your confirmation to our WhatsApp admin so it can be verified and processed.',
                  },
                  {
                    q: 'When are Robux orders delivered?',
                    a: 'Orders are accepted 24/7. Delivery is processed daily from 07:00 to 22:59 WIB. Orders placed between 23:00–23:59 WIB are delivered the next day starting at 07:00 WIB, and orders between 00:00–06:59 WIB are processed that same day starting at 07:00 WIB.',
                  },
                  {
                    q: 'Is my Roblox account safe? Do you need my password?',
                    a: 'Never. ArmettStore only asks for your Roblox username (@username) — never your password, email, or account cookies. Delivery is handled manually by our admin after payment is verified.',
                  },
                ]
              : [
                  {
                    q: 'Bagaimana cara order Robux di ArmettStore?',
                    a: 'Pilih paket 10R–2000R atau masukkan jumlah custom, isi username Roblox dan nomor WhatsApp pada halaman pemesanan. Pastikan profil akun Roblox yang muncul sudah benar sebelum mengirim pesanan.',
                  },
                  {
                    q: 'Bagaimana cara bayar dan konfirmasi?',
                    a: 'Setelah pesanan tercatat dan mendapat Order ID unik, lanjutkan pembayaran lewat QRIS sesuai arahan admin lalu kirim konfirmasi pesanan ke WhatsApp admin agar segera dicek dan diproses.',
                  },
                  {
                    q: 'Kapan jam proses pengiriman Robux?',
                    a: 'Pesanan diterima 24 jam. Pengiriman diproses setiap hari pukul 07.00–22.59 WIB. Pesanan pukul 23.00–23.59 WIB dikirim besok mulai jam 07.00 WIB, dan pukul 00.00–06.59 WIB diproses hari itu mulai jam 07.00 WIB.',
                  },
                  {
                    q: 'Apakah akun Roblox saya aman? Perlu password?',
                    a: 'Tidak pernah. ArmettStore hanya memerlukan username Roblox (@username), tanpa password, tanpa email, dan tanpa cookie akun. Pengiriman dilakukan manual oleh admin setelah pembayaran terverifikasi.',
                  },
                ]
            ).map((item) => (
              <div
                key={item.q}
                className="bg-white border border-[#E8DFF5] rounded-2xl p-5 sm:p-6 space-y-2"
              >
                <h3 className="font-display text-base font-bold text-[#221B30]">{item.q}</h3>
                <p className="text-sm text-[#625874] leading-relaxed">{item.a}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Contact */}
        <section id="kontak" className="bg-white border-t border-[#E8DFF5]">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 py-14 sm:py-16">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-8">
              <div>
                <p className="text-sm font-medium text-[#7C5CBF] mb-1">
                  {isEn ? 'Admin Contact' : 'Kontak Admin'}
                </p>
                <h2 className="font-display text-2xl font-bold text-[#221B30]">
                  {isEn
                    ? 'Have a question before ordering?'
                    : 'Ada pertanyaan sebelum memesan?'}
                </h2>
                <p className="text-sm text-[#625874] mt-2">
                  {isEn ? 'Operating hours: ' : 'Jam operasional: '}
                  {operatingHoursDisplay} · WhatsApp{' '}
                  <span className="font-mono text-[#221B30]">+{settings.whatsappNumber}</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <a
                  href={`https://wa.me/${formatWhatsappForUrl(settings.whatsappNumber)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] transition-colors whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="w-4 h-4" />
                  {isEn ? 'Chat Admin on WhatsApp' : 'Chat Admin WhatsApp'}
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E8DFF5] bg-[#FAF9FC]">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-10 py-12 text-sm text-[#625874]">
            {/* Column 1: Brand */}
            <div className="space-y-3 min-w-0">
              <p className="font-display text-lg font-bold tracking-tight text-[#221B30]">
                {BRAND_NAME}
              </p>
              <p className="text-xs leading-relaxed">
                {isEn
                  ? 'Buy Robux via username with QRIS payment and WhatsApp admin confirmation.'
                  : 'Top up Robux via username dengan pembayaran QRIS dan konfirmasi admin melalui WhatsApp.'}
              </p>
              <p className="text-xs font-medium text-[#403652]">
                {isEn
                  ? 'Admins never ask for your password.'
                  : 'Admin tidak pernah meminta password.'}
              </p>
            </div>

            {/* Column 2: Menu */}
            <div className="space-y-3 min-w-0">
              <h3 className="font-display text-xs font-bold uppercase tracking-wider text-[#221B30]">
                Menu
              </h3>
              <ul className="space-y-2 text-xs">
                <li>
                  <a href="#harga" className="hover:text-[#221B30] transition-colors">
                    {isEn ? 'Prices' : 'Harga'}
                  </a>
                </li>
                <li>
                  <a href="#custom" className="hover:text-[#221B30] transition-colors">
                    Custom
                  </a>
                </li>
                <li>
                  <a href="#cara-order" className="hover:text-[#221B30] transition-colors">
                    {isEn ? 'How to Order' : 'Cara Order'}
                  </a>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={handleOpenTracker}
                    className="hover:text-[#221B30] transition-colors cursor-pointer"
                  >
                    {isEn ? 'Track Order' : 'Cek Pesanan'}
                  </button>
                </li>
              </ul>
            </div>

            {/* Column 3: Help */}
            <div className="space-y-3 min-w-0">
              <h3 className="font-display text-xs font-bold uppercase tracking-wider text-[#221B30]">
                {isEn ? 'Help' : 'Bantuan'}
              </h3>
              <ul className="space-y-2 text-xs">
                <li>
                  <a
                    href={`https://wa.me/${formatWhatsappForUrl(settings.whatsappNumber)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#221B30] transition-colors"
                  >
                    {isEn ? 'Admin WhatsApp' : 'WhatsApp Admin'}
                  </a>
                </li>
                <li className="text-[#625874] leading-relaxed">{operatingHoursDisplay}</li>
                <li>
                  <a href="#faq" className="hover:text-[#221B30] transition-colors">
                    {isEn ? 'FAQ' : 'Pertanyaan Umum'}
                  </a>
                </li>
              </ul>
            </div>

            {/* Column 4: Follow */}
            <div className="space-y-3 min-w-0">
              <h3 className="font-display text-xs font-bold uppercase tracking-wider text-[#221B30]">
                {isEn ? 'Follow' : 'Ikuti'}
              </h3>
              <ul className="space-y-2 text-xs">
                <li>
                  <a
                    href={INSTAGRAM_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#221B30] transition-colors"
                  >
                    Instagram
                  </a>
                </li>
                {settings.whatsappGroupUrl?.trim() && (
                  <li>
                    <a
                      href={settings.whatsappGroupUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:text-[#221B30] transition-colors"
                    >
                      {isEn ? 'Community' : 'Komunitas'}
                    </a>
                  </li>
                )}
              </ul>
            </div>
          </div>

          <div className="border-t border-[#E8DFF5] py-5 text-xs text-[#625874] text-center sm:text-left">
            <p>
              © {new Date().getFullYear()} {BRAND_NAME}.{' '}
              {isEn
                ? 'Not affiliated with Roblox Corporation.'
                : 'Tidak berafiliasi dengan Roblox Corporation.'}
            </p>
          </div>
        </div>
      </footer>

      {liveToast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 w-[calc(100vw-2.5rem)] max-w-sm bg-white border border-[#E8DFF5] rounded-2xl shadow-lg p-4 flex items-start gap-3"
        >
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#7C5CBF]">
              {isEn ? 'New Announcement' : 'Pengumuman Baru'}
            </p>
            <p className="text-sm font-semibold text-[#221B30] mt-0.5 truncate">
              {liveToast.title}
            </p>
            <p className="text-xs text-[#625874] mt-1 leading-relaxed">{liveToast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setLiveToast(null)}
            aria-label={isEn ? 'Dismiss notification' : 'Tutup notifikasi'}
            className="text-[#6E6482] hover:text-[#221B30] shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
