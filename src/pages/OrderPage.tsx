import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Clock,
  Globe,
  Loader2,
  MessageCircle,
  ShoppingBag,
  Tag,
  User as UserIcon,
} from 'lucide-react';
import { doc, getDoc, onSnapshot, serverTimestamp, Timestamp, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  BRAND_NAME,
  DEFAULT_PRICE_PER_ROBUX,
  DEFAULT_STORE_SETTINGS,
  FLASH_SALE_DOC_ID,
  Product,
  PromoRecord,
  StoreSettings,
} from '../types/store';
import {
  formatIDR,
  formatMYR,
  formatWhatsappForUrl,
  generateOrderId,
  maskWhatsapp,
  normalizeWhatsapp,
  validateRobloxUsername,
  validateWhatsappInput,
} from '../utils/format';
import { getOperationalScheduleNotice } from '../utils/operationalHours';
import {
  formatFlashSaleEndText,
  getActiveFlashSaleForPackage,
  getNextFlashSaleBoundaryMs,
  isFlashSalePromo,
  selectBestPromo,
  toMillis,
} from '../utils/promo';
import { usePageMeta } from '../hooks/usePageMeta';
import { useFlashSaleNotifications } from '../hooks/useFlashSaleNotifications';
import { useLanguage } from '../i18n/LanguageContext';
import { SITE_URL } from '../config/site';
import { computePublicUntilDate, saveOrderEntry } from '../utils/orderExpiry';

interface RobloxProfile {
  exists: boolean;
  id?: number;
  username?: string;
  displayName?: string;
  hasVerifiedBadge?: boolean;
  avatarUrl?: string | null;
  error?: string;
  errorType?: 'NOT_FOUND' | 'INVALID_FORMAT' | 'UNAVAILABLE' | 'RATE_LIMITED';
  queriedUsername?: string;
}

const CUSTOM_MIN_ROBUX = 10;
const CUSTOM_MAX_ROBUX = 100000;
const CUSTOM_PRESETS = [10, 50, 100, 250, 500, 1000, 2000];

export function OrderPage() {
  const { lang, toggleLang } = useLanguage();
  const isEn = lang === 'en';
  const { productId: routeProductId } = useParams<{ productId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const isCustomRoute =
    !routeProductId || routeProductId === 'custom' || routeProductId === 'custom-robux';

  const rawRobuxParam = searchParams.get('robux');
  const parsedCustomRobux = (() => {
    if (!rawRobuxParam) return null;
    const num = Math.floor(Number(rawRobuxParam));
    if (!Number.isFinite(num) || num < CUSTOM_MIN_ROBUX || num > CUSTOM_MAX_ROBUX) {
      return null;
    }
    return num;
  })();

  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [firestoreProduct, setFirestoreProduct] = useState<Product | null>(null);
  const [productLoading, setProductLoading] = useState(!isCustomRoute);
  const [productNotFound, setProductNotFound] = useState(false);

  // Custom amount inline editor when query param is missing/invalid
  const [customDraft, setCustomDraft] = useState(rawRobuxParam || '100');

  // Order form state
  const [username, setUsername] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Live Roblox profile lookup state
  const [lookupLoading, setLookupLoading] = useState(false);
  const [robloxProfile, setRobloxProfile] = useState<RobloxProfile | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [confirmUnverifiedUsername, setConfirmUnverifiedUsername] = useState(false);
  const lookupAbortRef = useRef<AbortController | null>(null);
  const lookupSeqRef = useRef(0);

  // Promo code & auto-applied flash-sale state
  const [promoInput, setPromoInput] = useState('');
  const [promoLoading, setPromoLoading] = useState(false);
  const [manualPromo, setManualPromo] = useState<PromoRecord | null>(null);
  const [flashSale, setFlashSale] = useState<PromoRecord | null>(null);
  const [flashNowMs, setFlashNowMs] = useState(() => Date.now());
  const [promoError, setPromoError] = useState<string | null>(null);

  // Live store settings & flash-sale singleton
  useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'store'),
      (snap) => {
        if (snap.exists()) {
          setSettings({ ...DEFAULT_STORE_SETTINGS, ...(snap.data() as Partial<StoreSettings>) });
        }
      },
      () => {}
    );
    const unsubFlash = onSnapshot(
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
      unsubFlash();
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

  useFlashSaleNotifications({
    flashSale,
    scope: 'client',
    lang,
  });

  // Load Firestore product for /order/:productId
  useEffect(() => {
    if (isCustomRoute) {
      setProductLoading(false);
      setProductNotFound(false);
      setFirestoreProduct(null);
      return;
    }

    if (!routeProductId || !/^[A-Za-z0-9_-]{1,80}$/.test(routeProductId)) {
      setProductLoading(false);
      setProductNotFound(true);
      setFirestoreProduct(null);
      return;
    }

    setProductLoading(true);
    setProductNotFound(false);
    const unsub = onSnapshot(
      doc(db, 'products', routeProductId),
      (snap) => {
        setProductLoading(false);
        if (!snap.exists()) {
          setFirestoreProduct(null);
          setProductNotFound(true);
          return;
        }
        const data = { id: snap.id, ...snap.data() } as Product;
        if (!data.isActive) {
          setFirestoreProduct(null);
          setProductNotFound(true);
          return;
        }
        setFirestoreProduct(data);
        setProductNotFound(false);
      },
      () => {
        setProductLoading(false);
        setFirestoreProduct(null);
        setProductNotFound(true);
      }
    );

    return () => unsub();
  }, [isCustomRoute, routeProductId]);

  const ratePerRobux = settings.pricePerRobux || DEFAULT_PRICE_PER_ROBUX;
  const product: Product | null = isCustomRoute
    ? parsedCustomRobux !== null
      ? {
          id: 'custom-robux',
          name: `${parsedCustomRobux.toLocaleString(isEn ? 'en-US' : 'id-ID')} Robux (Custom)`,
          robux: parsedCustomRobux,
          price: parsedCustomRobux * ratePerRobux,
          description: isEn
            ? `Custom amount via Username at ${formatIDR(ratePerRobux)}/Robux.`
            : `Nominal custom via Username dengan tarif ${formatIDR(ratePerRobux)}/Robux.`,
          isActive: true,
          sortOrder: 0,
        }
      : null
    : firestoreProduct;

  const packageTitleLabel = product
    ? product.name
    : parsedCustomRobux !== null
      ? `${parsedCustomRobux.toLocaleString(isEn ? 'en-US' : 'id-ID')} Robux`
      : isEn
        ? 'Robux Package'
        : 'Paket Robux';
  usePageMeta({
    title: isEn
      ? `Order ${packageTitleLabel} — ArmettStore`
      : `Pesan ${packageTitleLabel} — ArmettStore`,
    noindex: true,
  });

  const storeName =
    !settings.storeName ||
    settings.storeName === 'IrmaStore' ||
    settings.storeName === 'ArmetStore'
      ? BRAND_NAME
      : settings.storeName;
  const storeIsOpen = settings.isOpen;
  const adminWhatsapp = settings.whatsappNumber;
  const openHour = settings.openHour ?? 7;
  const closeHour = settings.closeHour ?? 22;

  // Cleanup in-flight lookup on unmount
  useEffect(() => {
    return () => {
      lookupAbortRef.current?.abort();
    };
  }, []);

  // Re-validate applied promo if product tier/price changes
  useEffect(() => {
    if (!product || !manualPromo) return;
    const tierInvalid =
      Array.isArray(manualPromo.targetRobux) &&
      manualPromo.targetRobux.length > 0 &&
      !manualPromo.targetRobux.includes(product.robux);
    const minInvalid = product.price < manualPromo.minOrder;
    if (tierInvalid || minInvalid) {
      setManualPromo(null);
      setPromoError(
        tierInvalid
          ? isEn
            ? 'This promo code does not apply to the selected package.'
            : 'Kode promo tidak berlaku untuk paket yang dipilih.'
          : isEn
            ? `Minimum purchase of ${formatIDR(manualPromo.minOrder)} required for this code.`
            : `Minimal pembelian ${formatIDR(manualPromo.minOrder)} untuk kode ini.`
      );
    }
  }, [product?.id, product?.robux, product?.price, manualPromo, isEn]);

  const handleUsernameChange = (nextValue: string) => {
    lookupAbortRef.current?.abort();
    lookupAbortRef.current = null;
    lookupSeqRef.current += 1;
    setUsername(nextValue);
    setRobloxProfile(null);
    setLookupLoading(false);
    setAvatarFailed(false);
    setConfirmUnverifiedUsername(false);
    setError(null);
  };

  const fetchRobloxProfile = async (rawName: string): Promise<RobloxProfile | null> => {
    const clean = rawName.trim().replace(/^@/, '');
    if (validateRobloxUsername(clean, lang)) {
      lookupAbortRef.current?.abort();
      setRobloxProfile(null);
      setLookupLoading(false);
      return null;
    }

    lookupAbortRef.current?.abort();
    const controller = new AbortController();
    lookupAbortRef.current = controller;
    const reqId = ++lookupSeqRef.current;

    setLookupLoading(true);
    setAvatarFailed(false);
    setConfirmUnverifiedUsername(false);
    try {
      const apiBase =
        typeof window !== 'undefined' && window.location.hostname === 'www.armetstoreeee.my.id'
          ? SITE_URL
          : '';
      const res = await fetch(`${apiBase}/api/roblox/lookup?username=${encodeURIComponent(clean)}`, {
        signal: controller.signal,
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Non-JSON response');
      }
      const data = (await res.json()) as RobloxProfile;

      // Ignore stale responses if user kept typing or left page
      if (reqId !== lookupSeqRef.current) return null;

      const normalizedResult: RobloxProfile = {
        ...data,
        queriedUsername: clean,
        errorType: data.exists
          ? undefined
          : data.errorType ||
            (res.status === 429
              ? 'RATE_LIMITED'
              : res.status >= 500
                ? 'UNAVAILABLE'
                : res.status === 400
                  ? 'INVALID_FORMAT'
                  : 'NOT_FOUND'),
      };
      setRobloxProfile(normalizedResult);
      return normalizedResult;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return null;
      }
      if (reqId !== lookupSeqRef.current) return null;
      const fallback: RobloxProfile = {
        exists: false,
        queriedUsername: clean,
        errorType: 'UNAVAILABLE',
        error: isEn
          ? 'Roblox servers are temporarily unreachable. Check the confirmation box below if you are sure your username is correct.'
          : 'Server Roblox sedang gangguan / tidak dapat dihubungi. Centang konfirmasi di bawah jika kamu yakin username sudah benar.',
      };
      setRobloxProfile(fallback);
      return fallback;
    } finally {
      if (reqId === lookupSeqRef.current) {
        setLookupLoading(false);
      }
    }
  };

  // Auto-lookup Roblox profile after user pauses typing
  useEffect(() => {
    if (!product) return;
    const clean = username.trim().replace(/^@/, '');
    if (clean.length < 3 || validateRobloxUsername(clean)) {
      return;
    }

    const timer = setTimeout(() => {
      void fetchRobloxProfile(clean);
    }, 550);

    return () => {
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username, product?.id]);

  const scheduleNotice = getOperationalScheduleNotice(new Date(), { openHour, closeHour }, lang);
  const activeFlashForProduct = product
    ? getActiveFlashSaleForPackage(flashSale, product.robux, product.price, flashNowMs)
    : null;
  const bestPromo = product
    ? selectBestPromo({
        subtotal: product.price,
        robux: product.robux,
        flashSale,
        manualPromo,
        nowMs: flashNowMs,
        lang,
      })
    : {
        appliedPromo: null,
        discountAmount: 0,
        source: 'none' as const,
        notice: null,
        flashSaleDiscount: 0,
        manualDiscount: 0,
      };
  const appliedPromo = bestPromo.appliedPromo;
  const discountAmount = bestPromo.discountAmount;
  const finalPrice = product ? Math.max(0, product.price - discountAmount) : 0;
  const appliedDiscountLabel = appliedPromo
    ? isFlashSalePromo(appliedPromo.code)
      ? isEn
        ? `Flash Sale ${appliedPromo.discountValue}%`
        : `Diskon Cepat ${appliedPromo.discountValue}%`
      : appliedPromo.code
    : '';

  const handleApplyPromo = async () => {
    if (!product) return;
    const raw = promoInput.trim();
    if (!raw) {
      setManualPromo(null);
      setPromoError(null);
      return;
    }
    if (raw.toLowerCase() === FLASH_SALE_DOC_ID) {
      setManualPromo(null);
      setPromoError(
        activeFlashForProduct
          ? isEn
            ? `The ${activeFlashForProduct.promo.discountValue}% Flash Sale is already automatically applied to this package.`
            : `Diskon Cepat ${activeFlashForProduct.promo.discountValue}% sudah otomatis terpasang untuk paket ini.`
          : isEn
            ? 'Flash Sale is currently inactive or does not apply to this package.'
            : 'Diskon Cepat sedang tidak aktif atau tidak berlaku untuk paket ini.'
      );
      return;
    }
    const code = raw.toUpperCase();
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) {
      setManualPromo(null);
      setPromoError(isEn ? 'Invalid promo code format.' : 'Format kode promo tidak valid.');
      return;
    }

    setPromoLoading(true);
    setPromoError(null);
    try {
      const snap = await getDoc(doc(db, 'promos', code));
      if (!snap.exists()) {
        setManualPromo(null);
        setPromoError(isEn ? 'Promo code not found.' : 'Kode promo tidak ditemukan.');
        return;
      }
      const data = { id: snap.id, ...snap.data() } as PromoRecord;
      if (!data.isActive) {
        setManualPromo(null);
        setPromoError(isEn ? 'This promo code is no longer active.' : 'Kode promo sudah tidak aktif.');
        return;
      }
      const startMs = toMillis(data.startsAt);
      const endMs = toMillis(data.endsAt);
      const nowMs = Date.now();
      if (startMs !== null && nowMs < startMs) {
        setManualPromo(null);
        setPromoError(isEn ? 'This promo code is not active yet.' : 'Kode promo belum mulai berlaku.');
        return;
      }
      if (endMs !== null && nowMs > endMs) {
        setManualPromo(null);
        setPromoError(isEn ? 'This promo code has expired.' : 'Kode promo sudah kedaluwarsa.');
        return;
      }
      if (
        Array.isArray(data.targetRobux) &&
        data.targetRobux.length > 0 &&
        !data.targetRobux.includes(product.robux)
      ) {
        setManualPromo(null);
        const listLabel = data.targetRobux
          .slice()
          .sort((a, b) => a - b)
          .map((r) => `${r}R`)
          .join(', ');
        setPromoError(
          isEn
            ? `This promo code only applies to packages: ${listLabel}.`
            : `Kode promo ini khusus untuk paket ${listLabel}.`
        );
        return;
      }
      if (product.price < data.minOrder) {
        setManualPromo(null);
        setPromoError(
          isEn
            ? `Minimum purchase of ${formatIDR(data.minOrder)} required for this code.`
            : `Minimal pembelian ${formatIDR(data.minOrder)} untuk kode ini.`
        );
        return;
      }
      setManualPromo(data);
      setPromoError(null);
    } catch {
      setManualPromo(null);
      setPromoError(isEn ? 'Failed to verify promo code.' : 'Gagal memeriksa kode promo.');
    } finally {
      setPromoLoading(false);
    }
  };

  const cleanDirectUsername = username.trim().replace(/^@/, '');
  const directWaUrl = product
    ? `https://wa.me/${formatWhatsappForUrl(
        adminWhatsapp || '62895406016635'
      )}?text=${encodeURIComponent(
        [
          `Halo Admin *${storeName}*,`,
          'Saya ingin menanyakan / memesan paket berikut:',
          '────────────────────',
          `Paket      : ${product.name}`,
          ...(cleanDirectUsername ? [`Username   : @${cleanDirectUsername}`] : []),
          ...(appliedPromo && discountAmount > 0
            ? [
                `Harga Asli : ${formatIDR(product.price)}`,
                `Diskon     : ${
                  isFlashSalePromo(appliedPromo.code) ? 'Diskon Cepat' : appliedPromo.code
                } (-${formatIDR(discountAmount)})`,
              ]
            : []),
          `*Total     : ${formatIDR(finalPrice)}*`,
          '────────────────────',
          'Mohon informasinya. Terima kasih.',
        ].join('\n')
      )}`
    : '#';

  const getLocalizedLookupError = (profile: RobloxProfile | null, fallbackName: string): string => {
    if (!profile) return '';
    if (!isEn) {
      return (
        profile.error ||
        `Username "${fallbackName}" tidak ditemukan di Roblox. Mohon periksa ejaan Username.`
      );
    }
    const target = profile.queriedUsername || fallbackName;
    switch (profile.errorType) {
      case 'NOT_FOUND':
        return `Username "${target}" was not found on Roblox. Please double-check the spelling.`;
      case 'INVALID_FORMAT':
        return 'Invalid Roblox username format. Use 3–20 letters, numbers, or underscores (_).';
      case 'RATE_LIMITED':
        return 'Too many checks in a short time. Please wait a moment, or check the confirmation box below if you are sure your username is correct.';
      case 'UNAVAILABLE':
        return 'Roblox servers are temporarily unreachable. Check the confirmation box below if you are sure your username is correct.';
      default:
        return `Unable to verify username "${target}" right now. Please try again shortly.`;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product) return;

    if (!storeIsOpen) {
      setError(
        isEn
          ? 'The store is temporarily closed. Please try again during operating hours.'
          : 'Toko sedang tutup sementara. Silakan coba lagi pada jam operasional.'
      );
      return;
    }

    const inputClean = username.trim().replace(/^@/, '');
    const usernameError = validateRobloxUsername(inputClean, lang);
    if (usernameError) {
      setError(usernameError);
      return;
    }

    const cleanPhone = normalizeWhatsapp(whatsapp);
    const phoneError = validateWhatsappInput(cleanPhone, lang);
    if (phoneError) {
      setError(phoneError);
      return;
    }

    // Never reuse a stale profile from a previous username input
    let activeProfile =
      robloxProfile &&
      robloxProfile.queriedUsername &&
      robloxProfile.queriedUsername.toLowerCase() === inputClean.toLowerCase()
        ? robloxProfile
        : null;

    setError(null);
    setSubmitting(true);

    try {
      if (!activeProfile) {
        activeProfile = await fetchRobloxProfile(inputClean);
      }

      if (!activeProfile) {
        setError(
          isEn
            ? 'Checking your Roblox username. Please wait a moment and try submitting again.'
            : 'Sedang memeriksa username Roblox. Tunggu sebentar lalu coba tekan Bayar lagi.'
        );
        setSubmitting(false);
        return;
      }

      if (!activeProfile.exists) {
        if (activeProfile.errorType === 'NOT_FOUND' || activeProfile.errorType === 'INVALID_FORMAT') {
          setError(getLocalizedLookupError(activeProfile, inputClean));
          setSubmitting(false);
          return;
        }
        if (!confirmUnverifiedUsername) {
          setError(
            isEn
              ? 'Roblox servers are unavailable, so we could not verify your account automatically. Check the confirmation box above if you are sure the username is correct.'
              : 'Server Roblox sedang gangguan sehingga akun belum bisa dicek otomatis. Centang kotak konfirmasi username di atas jika kamu yakin sudah benar.'
          );
          setSubmitting(false);
          return;
        }
      }

      if (finalPrice < 1) {
        setError(isEn ? 'Order total cannot be Rp0.' : 'Total pembayaran tidak boleh Rp0.');
        setSubmitting(false);
        return;
      }

      const finalUsername =
        activeProfile.exists && activeProfile.username ? activeProfile.username : inputClean;
      const orderId = generateOrderId();
      const nowTs = serverTimestamp();
      const publicUntilDate = computePublicUntilDate();

      const orderDoc: Record<string, unknown> = {
        orderId,
        productId: product.id,
        productName: product.name.slice(0, 80),
        robux: Math.floor(product.robux),
        price: Math.floor(finalPrice),
        robloxUsername: finalUsername,
        maskedWhatsapp: maskWhatsapp(cleanPhone),
        status: 'Pending',
        adminNote: '',
        paymentMethod: 'whatsapp',
        publicUntil: Timestamp.fromDate(publicUntilDate),
        createdAt: nowTs,
        updatedAt: nowTs,
      };

      if (appliedPromo && discountAmount > 0) {
        orderDoc.promoCode = appliedPromo.code;
        orderDoc.discountAmount = Math.floor(discountAmount);
      }

      const batch = writeBatch(db);
      batch.set(doc(db, 'orders', orderId), orderDoc);
      batch.set(doc(db, 'orderPrivate', orderId), {
        orderId,
        whatsapp: cleanPhone,
        createdAt: nowTs,
      });

      await batch.commit();

      saveOrderEntry(orderId, publicUntilDate.getTime());

      navigate(`/pesanan/${encodeURIComponent(orderId)}`, {
        replace: true,
        state: {
          operationalNotice: getOperationalScheduleNotice(new Date(), { openHour, closeHour }, 'id')
            .message,
        },
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isEn
            ? 'Failed to save your order. Please check your internet connection and try again.'
            : 'Gagal menyimpan pesanan. Periksa koneksi internet kamu dan coba lagi.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleApplyCustomDraft = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Math.floor(Number(customDraft));
    if (!Number.isFinite(num) || num < CUSTOM_MIN_ROBUX || num > CUSTOM_MAX_ROBUX) return;
    setSearchParams({ robux: String(num) }, { replace: true });
  };

  return (
    <div className="min-h-screen bg-[#FAF9FC] text-[#221B30] flex flex-col">
      {/* Mobile-first sticky top bar */}
      <header className="sticky top-0 z-40 bg-[#FAF9FC]/95 backdrop-blur-md border-b border-[#E8DFF5]">
        <div className="max-w-lg lg:max-w-[980px] mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#403652] hover:text-[#221B30] py-1.5 pr-2 -ml-1 rounded-lg hover:bg-[#F3EFFA] transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>{isEn ? 'Back' : 'Kembali'}</span>
          </Link>
          <p className="font-display text-sm sm:text-base font-bold text-[#221B30] truncate">
            {isEn ? 'Order Form' : 'Form Pemesanan'}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              aria-label={isEn ? 'Ganti bahasa ke Indonesia' : 'Switch language to English'}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E8DFF5] bg-white text-[11px] font-semibold text-[#403652] hover:bg-[#F3EFFA] cursor-pointer"
            >
              <Globe className="w-3 h-3 text-[#7C5CBF]" />
              <span>{isEn ? 'ID' : 'EN'}</span>
            </button>
            <Link
              to="/pesanan"
              className="text-xs font-medium text-[#7C5CBF] hover:text-[#543991] whitespace-nowrap shrink-0 py-1.5 pl-1"
            >
              {isEn ? 'Track Order' : 'Cek Pesanan'}
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-lg lg:max-w-[980px] mx-auto px-4 sm:px-6 py-5 sm:py-8">
        {productLoading ? (
          <div className="bg-white border border-[#E8DFF5] rounded-2xl p-6 space-y-4 animate-pulse">
            <div className="h-5 w-1/3 rounded bg-[#F3EFFA]" />
            <div className="h-8 w-2/3 rounded bg-[#F3EFFA]" />
            <div className="h-12 w-full rounded-xl bg-[#F3EFFA]" />
            <div className="h-12 w-full rounded-xl bg-[#F3EFFA]" />
          </div>
        ) : isCustomRoute && parsedCustomRobux === null ? (
          <div className="bg-white border border-[#E8DFF5] rounded-2xl p-5 sm:p-6 space-y-5">
            <div>
              <p className="text-xs font-medium text-[#7C5CBF]">
                {isEn ? 'Custom Order' : 'Pesanan Custom'}
              </p>
              <h1 className="font-display text-xl font-bold text-[#221B30] mt-0.5">
                {isEn ? 'Choose Robux Amount' : 'Pilih Jumlah Robux'}
              </h1>
              <p className="text-xs text-[#625874] mt-1.5 leading-relaxed">
                {isEn ? 'Enter an amount between ' : 'Masukkan jumlah antara '}
                {CUSTOM_MIN_ROBUX} {isEn ? 'and ' : 'sampai '}
                {CUSTOM_MAX_ROBUX.toLocaleString(isEn ? 'en-US' : 'id-ID')} Robux.{' '}
                {isEn ? 'Current rate ' : 'Tarif saat ini '}
                <span className="font-mono font-semibold text-[#221B30]">
                  {formatIDR(ratePerRobux)}
                </span>
                /Robux.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {CUSTOM_PRESETS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => {
                    setCustomDraft(String(amt));
                    setSearchParams({ robux: String(amt) }, { replace: true });
                  }}
                  className="px-3 py-2 rounded-lg text-xs font-mono font-medium bg-[#F3EFFA] text-[#403652] hover:bg-[#7C5CBF] hover:text-white transition-colors cursor-pointer tabular-nums"
                >
                  {amt}R
                </button>
              ))}
            </div>

            <form onSubmit={handleApplyCustomDraft} className="space-y-3">
              <input
                type="number"
                min={CUSTOM_MIN_ROBUX}
                max={CUSTOM_MAX_ROBUX}
                step={1}
                required
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                placeholder={isEn ? 'Example: 100' : 'Contoh: 100'}
                className="w-full px-4 py-3 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-base font-mono font-semibold text-[#221B30] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF] tabular-nums"
              />
              <button
                type="submit"
                className="w-full min-h-[44px] py-3 px-5 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] transition-colors cursor-pointer"
              >
                {isEn ? 'Continue Custom Order' : 'Lanjutkan Pesanan Custom'}
              </button>
            </form>
          </div>
        ) : productNotFound || !product ? (
          <div className="bg-white border border-[#E8DFF5] rounded-2xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[#FEE2E2] text-[#991B1B] flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-[#221B30]">
                {isEn ? 'Package not found' : 'Paket tidak ditemukan'}
              </h1>
              <p className="text-xs sm:text-sm text-[#625874] mt-1 leading-relaxed">
                {isEn
                  ? 'The package you selected may no longer be active or the link is invalid.'
                  : 'Paket yang kamu pilih mungkin sudah tidak aktif atau tautan tidak valid.'}
              </p>
            </div>
            <Link
              to="/"
              className="inline-flex items-center justify-center gap-2 w-full min-h-[44px] py-3 px-5 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              {isEn ? 'Back to Price List' : 'Kembali ke Daftar Harga'}
            </Link>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 lg:gap-6 items-start"
          >
            {/* Mobile compact Package Summary (shown above form on small screens) */}
            <div className="lg:hidden bg-white border border-[#E8DFF5] rounded-2xl p-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#7C5CBF]">
                  {isCustomRoute
                    ? isEn
                      ? 'Custom Amount'
                      : 'Nominal Custom'
                    : isEn
                      ? 'Selected Package'
                      : 'Paket Dipilih'}
                </p>
                <h1 className="font-accent-mono text-lg font-bold text-[#221B30] mt-0.5 break-words">
                  {product.robux.toLocaleString(isEn ? 'en-US' : 'id-ID')} Robux
                </h1>
              </div>
              <div className="text-right shrink-0">
                <p className="text-xs text-[#625874]">{isEn ? 'Price' : 'Harga'}</p>
                {discountAmount > 0 && (
                  <p className="font-accent-mono text-xs text-[#6E6482] line-through">
                    {formatIDR(product.price)}
                  </p>
                )}
                <p className="font-accent-mono text-lg font-bold text-[#7C5CBF]">
                  {formatIDR(finalPrice)}
                </p>
                <p className="font-accent-mono text-[11px] text-[#6E6482]">
                  ≈ {formatMYR(finalPrice)} (MYR)
                </p>
              </div>
            </div>

            {/* Left Column: Customer Order Form Inputs */}
            <div className="lg:col-span-7 bg-white border border-[#E8DFF5] rounded-2xl p-4 sm:p-6 space-y-5 min-w-0">
              {!storeIsOpen && (
                <div className="flex items-start gap-2.5 rounded-xl bg-[#FEF3C7] p-3.5 text-xs text-[#92400E]">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {isEn
                      ? 'The store is temporarily closed. New orders cannot be submitted until the store reopens.'
                      : 'Toko saat ini sedang tutup sementara. Pemesanan baru tidak dapat dikirim sampai toko dibuka kembali.'}
                  </span>
                </div>
              )}

              <div>
                <label
                  htmlFor="roblox-username"
                  className="block text-sm font-medium text-[#221B30] mb-1.5"
                >
                  {isEn ? 'Roblox Username' : 'Username Roblox'}
                </label>
                <div className="flex gap-2">
                  <input
                    id="roblox-username"
                    type="text"
                    required
                    value={username}
                    onChange={(e) => handleUsernameChange(e.target.value)}
                    placeholder={isEn ? 'Example: Roblox' : 'Contoh: Roblox'}
                    maxLength={20}
                    autoComplete="off"
                    className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-base sm:text-sm text-[#221B30] placeholder:text-[#6E6482] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
                  />
                  <button
                    type="button"
                    onClick={() => void fetchRobloxProfile(username)}
                    disabled={lookupLoading || username.trim().length < 3}
                    className="px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#E8DFF5] bg-white text-xs font-medium text-[#543991] hover:bg-[#F3EFFA] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {lookupLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : isEn ? 'Check' : 'Cek'}
                  </button>
                </div>

                {/* Live Roblox Profile Preview Card */}
                {lookupLoading && (
                  <div className="mt-2.5 flex items-center gap-2.5 rounded-xl bg-[#FAF9FC] border border-[#E8DFF5] px-3.5 py-2.5 text-xs text-[#625874]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#7C5CBF] shrink-0" />
                    <span>
                      {isEn
                        ? 'Checking profile live from Roblox servers...'
                        : 'Membaca profil langsung dari server Roblox...'}
                    </span>
                  </div>
                )}

                {!lookupLoading &&
                  robloxProfile?.exists &&
                  robloxProfile.queriedUsername?.toLowerCase() ===
                    cleanDirectUsername.toLowerCase() && (
                    <div className="mt-2.5 flex items-center gap-3 rounded-xl bg-[#F3EFFA] border border-[#E0D4F2] p-3">
                      <div className="w-11 h-11 rounded-xl overflow-hidden bg-white border border-[#E8DFF5] shrink-0 flex items-center justify-center">
                        {robloxProfile.avatarUrl && !avatarFailed ? (
                          <img
                            src={robloxProfile.avatarUrl}
                            alt={`Roblox avatar ${robloxProfile.username}`}
                            referrerPolicy="no-referrer"
                            onError={() => setAvatarFailed(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <UserIcon className="w-5 h-5 text-[#7C5CBF]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <p className="text-sm font-semibold text-[#221B30] truncate">
                            {robloxProfile.displayName}
                          </p>
                          {robloxProfile.hasVerifiedBadge && (
                            <BadgeCheck
                              className="w-4 h-4 text-[#7C5CBF] shrink-0"
                              aria-label={isEn ? 'Verified Roblox account' : 'Akun Roblox terverifikasi'}
                            />
                          )}
                        </div>
                        <p className="text-xs font-mono text-[#625874] truncate">
                          @{robloxProfile.username}
                        </p>
                      </div>
                      <span className="text-[11px] font-medium text-[#166534] bg-[#DCFCE7] px-2 py-0.5 rounded-md shrink-0">
                        OK
                      </span>
                    </div>
                  )}

                {!lookupLoading &&
                  robloxProfile &&
                  !robloxProfile.exists &&
                  robloxProfile.queriedUsername?.toLowerCase() ===
                    cleanDirectUsername.toLowerCase() &&
                  robloxProfile.error && (
                    <div
                      className={`mt-2 rounded-xl px-3.5 py-2.5 text-xs space-y-2 ${
                        robloxProfile.errorType === 'NOT_FOUND' ||
                        robloxProfile.errorType === 'INVALID_FORMAT'
                          ? 'bg-[#FEE2E2] text-[#991B1B] border border-[#FECACA]'
                          : 'bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A]'
                      }`}
                    >
                      <p className="leading-relaxed">
                        {getLocalizedLookupError(robloxProfile, cleanDirectUsername)}
                      </p>
                      {(robloxProfile.errorType === 'UNAVAILABLE' ||
                        robloxProfile.errorType === 'RATE_LIMITED') && (
                        <label className="flex items-start gap-2 cursor-pointer font-medium">
                          <input
                            type="checkbox"
                            checked={confirmUnverifiedUsername}
                            onChange={(e) => setConfirmUnverifiedUsername(e.target.checked)}
                            className="mt-0.5 accent-[#7C5CBF]"
                          />
                          <span>
                            {isEn ? (
                              <>
                                I have double-checked that <strong>@{cleanDirectUsername}</strong>{' '}
                                is correct and accept responsibility for any typo.
                              </>
                            ) : (
                              <>
                                Saya sudah memastikan username{' '}
                                <strong>@{cleanDirectUsername}</strong> benar dan siap bertanggung
                                jawab jika salah ketik.
                              </>
                            )}
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                <p className="text-xs text-[#625874] mt-1.5">
                  {isEn
                    ? 'Make sure to enter your Username (@), not your Display Name.'
                    : 'Pastikan memakai Username (@), bukan Display Name.'}
                </p>
              </div>

              <div>
                <label
                  htmlFor="customer-whatsapp"
                  className="block text-sm font-medium text-[#221B30] mb-1.5"
                >
                  {isEn ? 'WhatsApp Number' : 'Nomor WhatsApp'}
                </label>
                <input
                  id="customer-whatsapp"
                  type="tel"
                  required
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder={isEn ? 'Example: +6281234567890' : 'Contoh: 081234567890'}
                  maxLength={20}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-base sm:text-sm text-[#221B30] placeholder:text-[#6E6482] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
                />
                <p className="text-xs text-[#625874] mt-1.5">
                  {isEn
                    ? `Your number is kept private and only visible to ${storeName} admins.`
                    : `Nomor kamu disimpan aman dan hanya dapat dilihat oleh admin ${storeName}.`}
                </p>
              </div>

              <div>
                <label
                  htmlFor="promo-code"
                  className="block text-sm font-medium text-[#221B30] mb-1.5"
                >
                  {isEn ? 'Promo Code (optional)' : 'Kode Promo (opsional)'}
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Tag className="w-4 h-4 text-[#6E6482] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="promo-code"
                      type="text"
                      value={promoInput}
                      onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                      placeholder={isEn ? 'Example: ARMETT10' : 'Contoh: ARMETT10'}
                      maxLength={24}
                      autoComplete="off"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-base sm:text-sm font-mono uppercase text-[#221B30] placeholder:text-[#6E6482] placeholder:normal-case placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleApplyPromo()}
                    disabled={promoLoading}
                    className="px-4 py-2.5 min-h-[44px] rounded-xl border border-[#E8DFF5] bg-white text-xs font-medium text-[#543991] hover:bg-[#F3EFFA] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {promoLoading ? (isEn ? 'Check...' : 'Cek...') : isEn ? 'Apply' : 'Pakai'}
                  </button>
                </div>
                {activeFlashForProduct && (
                  <div className="mt-2 rounded-xl bg-[#DCFCE7] border border-[#BBF7D0] px-3 py-2 text-xs text-[#166534] space-y-0.5">
                    <p className="font-accent-mono font-semibold">
                      {isEn
                        ? `${activeFlashForProduct.promo.discountValue}% Flash Sale applied automatically — save ${formatIDR(activeFlashForProduct.discountAmount)}!`
                        : `Diskon Cepat ${activeFlashForProduct.promo.discountValue}% aktif otomatis — hemat ${formatIDR(activeFlashForProduct.discountAmount)}!`}
                    </p>
                    <p className="text-[11px] opacity-90">
                      {formatFlashSaleEndText(
                        activeFlashForProduct.promo.endsAt,
                        new Date(flashNowMs),
                        lang
                      )}
                      {isEn
                        ? '. Only 1 discount per order; if you enter a bigger code, that code will be used instead.'
                        : '. Hanya 1 diskon per pesanan; jika kamu memasukkan kode yang lebih besar, kode tersebut yang dipakai.'}
                    </p>
                  </div>
                )}
                {bestPromo.notice && (
                  <p className="mt-1.5 text-xs text-[#543991] font-medium leading-relaxed">
                    {bestPromo.notice}
                  </p>
                )}
                {appliedPromo &&
                  discountAmount > 0 &&
                  !bestPromo.notice &&
                  !isFlashSalePromo(appliedPromo.code) && (
                    <p className="mt-1.5 text-xs text-[#166534]">
                      {isEn ? 'Promo ' : 'Promo '}
                      <span className="font-mono font-semibold">{appliedPromo.code}</span>{' '}
                      {isEn ? 'applied — save ' : 'aktif — hemat '}
                      {formatIDR(discountAmount)} (≈ {formatMYR(discountAmount)}).
                    </p>
                  )}
                {promoError && <p className="mt-1.5 text-xs text-[#991B1B]">{promoError}</p>}
              </div>
            </div>

            {/* Right Column: Sticky Summary, WIB Notice & Submit Actions on Desktop */}
            <div className="lg:col-span-5 lg:sticky lg:top-20 bg-white border border-[#E8DFF5] rounded-2xl p-4 sm:p-6 space-y-4 min-w-0">
              {/* Desktop Package Summary Header */}
              <div className="hidden lg:flex items-start justify-between gap-3 pb-4 border-b border-[#E8DFF5]">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#7C5CBF]">
                    {isCustomRoute
                      ? isEn
                        ? 'Custom Amount'
                        : 'Nominal Custom'
                      : isEn
                        ? 'Selected Package'
                        : 'Paket Dipilih'}
                  </p>
                  <p className="font-accent-mono text-xl font-bold text-[#221B30] mt-0.5 break-words">
                    {product.robux.toLocaleString(isEn ? 'en-US' : 'id-ID')} Robux
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs text-[#625874]">{isEn ? 'Price' : 'Harga'}</p>
                  {discountAmount > 0 && (
                    <p className="font-accent-mono text-xs text-[#6E6482] line-through">
                      {formatIDR(product.price)}
                    </p>
                  )}
                  <p className="font-accent-mono text-xl font-bold text-[#7C5CBF]">
                    {formatIDR(finalPrice)}
                  </p>
                  <p className="font-accent-mono text-[11px] text-[#6E6482]">
                    ≈ {formatMYR(finalPrice)} (MYR)
                  </p>
                </div>
              </div>

              {/* Operational Hours Notice (WIB / Asia/Jakarta) before Pay button */}
              <div
                className={`flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs border ${
                  scheduleNotice.state === 'active'
                    ? 'bg-[#FAF9FC] border-[#E8DFF5] text-[#403652]'
                    : 'bg-[#FEF3C7] border-[#FDE68A] text-[#92400E]'
                }`}
              >
                <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <p className="font-medium leading-relaxed">{scheduleNotice.message}</p>
                  <p className="text-[11px] opacity-80">
                    {isEn
                      ? `Orders accepted 24/7 · ${scheduleNotice.wibTime}`
                      : `Pesanan tetap diterima 24 jam · ${scheduleNotice.wibTime}`}
                  </p>
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-xl bg-[#FEE2E2] p-3 text-xs text-[#991B1B]">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{error}</span>
                </div>
              )}

              <div className="space-y-2.5">
                {discountAmount > 0 && (
                  <>
                    <div className="flex items-center justify-between text-xs text-[#625874] gap-2">
                      <span>{isEn ? 'Original price' : 'Harga asli'}</span>
                      <span className="font-accent-mono line-through text-[#6E6482] shrink-0">
                        {formatIDR(product.price)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-[#625874] gap-2">
                      <span className="truncate">
                        {isEn ? `Discount (${appliedDiscountLabel})` : `Diskon (${appliedDiscountLabel})`}
                      </span>
                      <span className="font-accent-mono text-[#166534] shrink-0">
                        -{formatIDR(discountAmount)}
                      </span>
                    </div>
                  </>
                )}
                <div className="flex items-center justify-between text-sm gap-2">
                  <span className="text-[#625874]">{isEn ? 'Total due' : 'Total bayar'}</span>
                  <div className="text-right shrink-0">
                    <span className="font-accent-mono text-base font-bold text-[#221B30] block">
                      {formatIDR(finalPrice)}
                    </span>
                    <span className="font-accent-mono text-[11px] text-[#6E6482]">
                      ≈ {formatMYR(finalPrice)} (MYR)
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !storeIsOpen}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <ShoppingBag className="w-4 h-4 shrink-0" />
                  {submitting
                    ? isEn
                      ? 'Saving order...'
                      : 'Menyimpan pesanan...'
                    : isEn
                      ? 'Place Order Now'
                      : 'Buat Pesanan Sekarang'}
                </button>

                <a
                  href={directWaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-[#E8DFF5] bg-white text-[#403652] text-sm font-medium hover:bg-[#F3EFFA] transition-colors"
                >
                  <MessageCircle className="w-4 h-4 text-[#7C5CBF] shrink-0" />
                  <span>{isEn ? 'Order Manually via WhatsApp' : 'Order Manual via WhatsApp'}</span>
                </a>
              </div>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
