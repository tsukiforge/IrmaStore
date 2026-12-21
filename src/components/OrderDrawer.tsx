import { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import {
  X,
  Check,
  Copy,
  ExternalLink,
  MessageCircle,
  AlertCircle,
  BadgeCheck,
  Loader2,
  Tag,
  Clock,
  RefreshCw,
  CheckCircle2,
  QrCode,
  User as UserIcon,
} from 'lucide-react';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { BRAND_NAME, OrderRecord, OrderStatus, Product, PromoRecord } from '../types/store';
import {
  calculatePromoDiscount,
  formatIDR,
  formatMYR,
  formatWhatsappForUrl,
  getStatusLabel,
  getStatusStyle,
  normalizeWhatsapp,
  validateRobloxUsername,
  validateWhatsappInput,
} from '../utils/format';
import {
  buildFastTrackWaUrl,
  buildPaymentProofWaUrl,
  getOperationalScheduleNotice,
  hasPaidWaRedirected,
  markPaidWaRedirected,
} from '../utils/operationalHours';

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

interface OrderDrawerProps {
  product: Product | null;
  storeIsOpen: boolean;
  adminWhatsapp: string;
  storeName?: string;
  openHour?: number;
  closeHour?: number;
  onClose: () => void;
  onOrderCreated: (orderId: string) => void;
}

interface CreatedOrderResult {
  orderId: string;
  username: string;
  robux: number;
  price: number;
  status: OrderStatus;
  qrString: string | null;
  qrImageUrl: string | null;
  paymentExpiryAt: string | null;
  operationalNotice: string;
}

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function OrderDrawer({
  product,
  storeIsOpen,
  adminWhatsapp,
  storeName = BRAND_NAME,
  openHour = 7,
  closeHour = 22,
  onClose,
  onOrderCreated,
}: OrderDrawerProps) {
  const [username, setUsername] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdOrder, setCreatedOrder] = useState<CreatedOrderResult | null>(null);
  const [copied, setCopied] = useState(false);

  // QRIS rendering & live payment status state
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [paymentCheckMessage, setPaymentCheckMessage] = useState<string | null>(null);
  const [redirectCountdown, setRedirectCountdown] = useState<number | null>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const redirectIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const redirectTriggeredForRef = useRef<string | null>(null);

  // Live Roblox profile lookup state
  const [lookupLoading, setLookupLoading] = useState(false);
  const [robloxProfile, setRobloxProfile] = useState<RobloxProfile | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [confirmUnverifiedUsername, setConfirmUnverifiedUsername] = useState(false);
  const lookupAbortRef = useRef<AbortController | null>(null);
  const lookupSeqRef = useRef(0);

  // Promo code state
  const [promoInput, setPromoInput] = useState('');
  const [promoLoading, setPromoLoading] = useState(false);
  const [appliedPromo, setAppliedPromo] = useState<PromoRecord | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);

  const clearRedirectTimers = () => {
    if (redirectTimerRef.current) {
      clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
    if (redirectIntervalRef.current) {
      clearInterval(redirectIntervalRef.current);
      redirectIntervalRef.current = null;
    }
  };

  useEffect(() => {
    lookupAbortRef.current?.abort();
    lookupAbortRef.current = null;
    lookupSeqRef.current += 1;
    clearRedirectTimers();
    redirectTriggeredForRef.current = null;
    setRedirectCountdown(null);
    setUsername('');
    setWhatsapp('');
    setError(null);
    setCreatedOrder(null);
    setCopied(false);
    setQrDataUrl(null);
    setRemainingMs(0);
    setCheckingPayment(false);
    setPaymentCheckMessage(null);
    setRobloxProfile(null);
    setLookupLoading(false);
    setAvatarFailed(false);
    setConfirmUnverifiedUsername(false);
    setPromoInput('');
    setPromoLoading(false);
    setAppliedPromo(null);
    setPromoError(null);
  }, [product?.id, product?.robux]);

  useEffect(() => {
    return () => {
      lookupAbortRef.current?.abort();
      clearRedirectTimers();
    };
  }, []);

  // Generate QR code image locally from qrString
  useEffect(() => {
    let active = true;
    if (!createdOrder?.qrString) {
      setQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(createdOrder.qrString, {
      width: 280,
      margin: 2,
      color: {
        dark: '#221B30',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [createdOrder?.qrString]);

  // Countdown timer for QRIS expiry
  useEffect(() => {
    if (!createdOrder?.paymentExpiryAt || createdOrder.status !== 'Pending') {
      setRemainingMs(0);
      return;
    }
    const expiryMs = new Date(createdOrder.paymentExpiryAt).getTime();
    if (!Number.isFinite(expiryMs)) return;

    const updateTimer = () => {
      setRemainingMs(Math.max(0, expiryMs - Date.now()));
    };
    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [createdOrder?.paymentExpiryAt, createdOrder?.status]);

  // Real-time Firestore listener for payment status transitions
  useEffect(() => {
    if (!createdOrder?.orderId) return;
    const unsub = onSnapshot(
      doc(db, 'orders', createdOrder.orderId),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as Partial<OrderRecord>;
        if (!data.status) return;
        setCreatedOrder((prev) =>
          prev
            ? {
                ...prev,
                status: data.status as OrderStatus,
                paymentExpiryAt: data.paymentExpiryAt ?? prev.paymentExpiryAt,
              }
            : prev
        );
      },
      () => {
        // Ignore transient listener errors; manual re-check button remains available
      }
    );
    return () => unsub();
  }, [createdOrder?.orderId]);

  const latestWaParamsRef = useRef({
    adminWhatsapp,
    storeName,
    openHour,
    closeHour,
    username: createdOrder?.username ?? '',
    robux: createdOrder?.robux ?? 0,
    price: createdOrder?.price ?? 0,
    operationalNotice: createdOrder?.operationalNotice ?? '',
  });
  latestWaParamsRef.current = {
    adminWhatsapp,
    storeName,
    openHour,
    closeHour,
    username: createdOrder?.username ?? '',
    robux: createdOrder?.robux ?? 0,
    price: createdOrder?.price ?? 0,
    operationalNotice: createdOrder?.operationalNotice ?? '',
  };

  // Auto-redirect once to admin WhatsApp 3 seconds after order first becomes Paid
  useEffect(() => {
    if (!createdOrder?.orderId || createdOrder.status !== 'Paid') {
      clearRedirectTimers();
      setRedirectCountdown(null);
      return;
    }

    const orderId = createdOrder.orderId;
    if (redirectTriggeredForRef.current === orderId || hasPaidWaRedirected(orderId)) {
      return;
    }

    clearRedirectTimers();
    setRedirectCountdown(3);
    redirectIntervalRef.current = setInterval(() => {
      setRedirectCountdown((prev) => {
        if (prev === null || prev <= 1) return null;
        return prev - 1;
      });
    }, 1000);

    redirectTimerRef.current = setTimeout(() => {
      clearRedirectTimers();
      if (hasPaidWaRedirected(orderId)) return;
      redirectTriggeredForRef.current = orderId;
      markPaidWaRedirected(orderId);
      setRedirectCountdown(null);
      const latest = latestWaParamsRef.current;
      const noticeText =
        latest.operationalNotice ||
        getOperationalScheduleNotice(new Date(), {
          openHour: latest.openHour,
          closeHour: latest.closeHour,
        }).message;
      const targetUrl = buildPaymentProofWaUrl({
        adminPhone: latest.adminWhatsapp,
        orderId,
        username: latest.username,
        robux: latest.robux,
        price: latest.price,
        operationalNotice: noticeText,
        storeName: latest.storeName,
      });
      window.location.href = targetUrl;
    }, 3000);

    return () => {
      clearRedirectTimers();
    };
  }, [createdOrder?.orderId, createdOrder?.status]);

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
    if (validateRobloxUsername(clean)) {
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
      const res = await fetch(`/api/roblox/lookup?username=${encodeURIComponent(clean)}`, {
        signal: controller.signal,
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Non-JSON response');
      }
      const data = (await res.json()) as RobloxProfile;

      // Ignore stale responses if user kept typing or closed modal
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
        error:
          'Server Roblox sedang gangguan / tidak dapat dihubungi. Centang konfirmasi di bawah jika kamu yakin username sudah benar.',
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
    if (!product || createdOrder) return;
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
  }, [username, product?.id, createdOrder]);

  if (!product) return null;

  const scheduleNotice = getOperationalScheduleNotice(new Date(), { openHour, closeHour });
  const discountAmount = appliedPromo ? calculatePromoDiscount(product.price, appliedPromo) : 0;
  const finalPrice = Math.max(0, product.price - discountAmount);

  const handleApplyPromo = async () => {
    const code = promoInput.trim().toUpperCase();
    if (!code) {
      setAppliedPromo(null);
      setPromoError(null);
      return;
    }
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) {
      setAppliedPromo(null);
      setPromoError('Format kode promo tidak valid.');
      return;
    }

    setPromoLoading(true);
    setPromoError(null);
    try {
      const snap = await getDoc(doc(db, 'promos', code));
      if (!snap.exists()) {
        setAppliedPromo(null);
        setPromoError('Kode promo tidak ditemukan.');
        return;
      }
      const data = { id: snap.id, ...snap.data() } as PromoRecord;
      if (!data.isActive) {
        setAppliedPromo(null);
        setPromoError('Kode promo sudah tidak aktif.');
        return;
      }
      if (
        Array.isArray(data.targetRobux) &&
        data.targetRobux.length > 0 &&
        !data.targetRobux.includes(product.robux)
      ) {
        setAppliedPromo(null);
        const listLabel = data.targetRobux
          .slice()
          .sort((a, b) => a - b)
          .map((r) => `${r}R`)
          .join(', ');
        setPromoError(`Kode promo ini khusus untuk paket ${listLabel}.`);
        return;
      }
      if (product.price < data.minOrder) {
        setAppliedPromo(null);
        setPromoError(`Minimal pembelian ${formatIDR(data.minOrder)} untuk kode ini.`);
        return;
      }
      setAppliedPromo(data);
      setPromoError(null);
    } catch {
      setAppliedPromo(null);
      setPromoError('Gagal memeriksa kode promo.');
    } finally {
      setPromoLoading(false);
    }
  };

  const cleanDirectUsername = username.trim().replace(/^@/, '');
  const directWaLines = [
    `Halo Admin *${storeName}*,`,
    'Saya ingin menanyakan / memesan paket berikut:',
    '────────────────────',
    `Paket      : ${product.name}`,
    ...(cleanDirectUsername ? [`Username   : @${cleanDirectUsername}`] : []),
    ...(appliedPromo && discountAmount > 0
      ? [`Promo      : ${appliedPromo.code} (-${formatIDR(discountAmount)})`]
      : []),
    `*Total     : ${formatIDR(finalPrice)}*`,
    '────────────────────',
    'Mohon informasinya. Terima kasih.',
  ];
  const directWaUrl = `https://wa.me/${formatWhatsappForUrl(
    adminWhatsapp || '62895406016635'
  )}?text=${encodeURIComponent(directWaLines.join('\n'))}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeIsOpen) {
      setError('Toko sedang tutup sementara. Silakan coba lagi pada jam operasional.');
      return;
    }

    const inputClean = username.trim().replace(/^@/, '');
    const usernameError = validateRobloxUsername(inputClean);
    if (usernameError) {
      setError(usernameError);
      return;
    }

    const cleanPhone = normalizeWhatsapp(whatsapp);
    const phoneError = validateWhatsappInput(cleanPhone);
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
        setError('Sedang memeriksa username Roblox. Tunggu sebentar lalu coba tekan Bayar lagi.');
        setSubmitting(false);
        return;
      }

      if (!activeProfile.exists) {
        if (activeProfile.errorType === 'NOT_FOUND' || activeProfile.errorType === 'INVALID_FORMAT') {
          setError(
            activeProfile.error ||
              `Username "${inputClean}" tidak ditemukan di Roblox. Mohon periksa ejaan Username.`
          );
          setSubmitting(false);
          return;
        }
        if (!confirmUnverifiedUsername) {
          setError(
            'Server Roblox sedang gangguan sehingga akun belum bisa dicek otomatis. Centang kotak konfirmasi username di atas jika kamu yakin sudah benar.'
          );
          setSubmitting(false);
          return;
        }
      }

      // Send ONLY product identifier / customRobux, username, whatsapp, promoCode — NEVER price!
      const res = await fetch('/api/payment/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: product.id,
          ...(product.id === 'custom-robux' ? { customRobux: product.robux } : {}),
          username: inputClean,
          whatsapp: cleanPhone,
          promoCode: appliedPromo?.code || '',
          confirmUnverifiedUsername,
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Server pembayaran belum tersedia.');
      }

      const data = (await res.json()) as {
        error?: string;
        orderId?: string;
        username?: string;
        robux?: number;
        price?: number;
        status?: OrderStatus;
        qrString?: string | null;
        qrImageUrl?: string | null;
        paymentExpiryAt?: string | null;
        operationalNotice?: string;
      };

      if (!res.ok || !data.orderId) {
        setError(data.error || 'Gagal membuat transaksi QRIS. Silakan coba lagi.');
        return;
      }

      setCreatedOrder({
        orderId: data.orderId,
        username: data.username || inputClean,
        robux: data.robux ?? product.robux,
        price: data.price ?? finalPrice,
        status: data.status || 'Pending',
        qrString: data.qrString || null,
        qrImageUrl: data.qrImageUrl || null,
        paymentExpiryAt: data.paymentExpiryAt || null,
        operationalNotice: data.operationalNotice || scheduleNotice.message,
      });
      setPaymentCheckMessage(null);
      onOrderCreated(data.orderId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal terhubung ke server pembayaran QRIS. Periksa koneksi internet kamu.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecheckPayment = async () => {
    if (!createdOrder) return;
    setCheckingPayment(true);
    setPaymentCheckMessage(null);
    try {
      const res = await fetch(
        `/api/payment/status?orderId=${encodeURIComponent(createdOrder.orderId)}`
      );
      const data = (await res.json()) as {
        status?: OrderStatus;
        error?: string;
        operationalNotice?: string;
      };
      if (!res.ok) {
        setPaymentCheckMessage(data.error || 'Gagal memeriksa status pembayaran.');
        return;
      }
      if (data.status) {
        setCreatedOrder((prev) =>
          prev
            ? {
                ...prev,
                status: data.status as OrderStatus,
                operationalNotice: data.operationalNotice || prev.operationalNotice,
              }
            : prev
        );
        if (data.status === 'Paid' || data.status === 'Processing' || data.status === 'Completed') {
          setPaymentCheckMessage('Pembayaran berhasil dikonfirmasi!');
        } else if (data.status === 'Cancelled') {
          setPaymentCheckMessage('Pembayaran telah kedaluwarsa atau dibatalkan.');
        } else {
          setPaymentCheckMessage('Pembayaran masih menunggu. Jika sudah scan, tunggu beberapa detik lalu cek ulang.');
        }
      }
    } catch {
      setPaymentCheckMessage('Tidak dapat memeriksa status saat ini. Coba lagi sebentar.');
    } finally {
      setCheckingPayment(false);
    }
  };

  const handleCopyOrderId = async () => {
    if (!createdOrder) return;
    try {
      await navigator.clipboard.writeText(createdOrder.orderId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API fallback ignored
    }
  };

  const isPaidOrFurther =
    createdOrder &&
    (createdOrder.status === 'Paid' ||
      createdOrder.status === 'Processing' ||
      createdOrder.status === 'Completed');
  const isExpired =
    createdOrder &&
    createdOrder.status === 'Pending' &&
    Boolean(createdOrder.paymentExpiryAt) &&
    remainingMs <= 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#221B30]/40 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-drawer-title"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl border border-[#E8DFF5] max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-[#E8DFF5]">
          <div>
            <p className="text-xs font-medium text-[#7C5CBF]">
              {createdOrder
                ? isPaidOrFurther
                  ? 'Pembayaran Terverifikasi'
                  : 'Pembayaran QRIS Otomatis'
                : 'Form Pemesanan'}
            </p>
            <h2
              id="order-drawer-title"
              className="font-display text-xl font-bold text-[#221B30] mt-0.5"
            >
              {createdOrder
                ? isPaidOrFurther
                  ? 'Pesanan Sudah Dibayar'
                  : createdOrder.status === 'Cancelled'
                    ? 'Pembayaran Dibatalkan'
                    : 'Scan QRIS untuk Membayar'
                : product.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup form"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#625874] hover:bg-[#F3EFFA] hover:text-[#221B30] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6">
          {createdOrder ? (
            <div className="space-y-5">
              {/* Order ID + Live Status */}
              <div className="rounded-xl bg-[#F3EFFA] p-4 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-[#625874]">Order ID Unik</span>
                  <button
                    type="button"
                    onClick={handleCopyOrderId}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7C5CBF] hover:text-[#543991] cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Tersalin' : 'Salin Kode'}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <p className="font-mono text-lg font-semibold text-[#221B30] tracking-wide">
                    {createdOrder.orderId}
                  </p>
                  <span
                    className={`inline-block text-xs font-medium px-2.5 py-1 rounded-md ${getStatusStyle(
                      createdOrder.status
                    )}`}
                  >
                    {getStatusLabel(createdOrder.status)}
                  </span>
                </div>
              </div>

              {/* Paid Success Banner + Operational Hours */}
              {isPaidOrFurther && (
                <div className="rounded-xl bg-[#DCFCE7] border border-[#BBF7D0] p-4 space-y-2">
                  <div className="flex items-start gap-2.5 text-[#14532D]">
                    <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-[#166534]" />
                    <div className="space-y-1 text-xs">
                      <p className="text-sm font-semibold">
                        Pembayaran QRIS berhasil diterima!
                      </p>
                      <p className="leading-relaxed">
                        {createdOrder.operationalNotice || scheduleNotice.message}
                      </p>
                      {createdOrder.status === 'Paid' && redirectCountdown !== null && (
                        <p className="font-semibold text-[#166534] pt-0.5">
                          Mengarahkan otomatis ke WhatsApp admin dalam {redirectCountdown} detik...
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* QRIS Payment Box (only while Pending) */}
              {createdOrder.status === 'Pending' && (
                <div className="rounded-2xl border border-[#E8DFF5] bg-[#FAF9FC] p-5 flex flex-col items-center text-center space-y-3">
                  <div className="w-full flex items-center justify-between text-xs text-[#625874]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#221B30]">
                      <QrCode className="w-4 h-4 text-[#7C5CBF]" />
                      QRIS (Semua E-Wallet & M-Banking)
                    </span>
                    {createdOrder.paymentExpiryAt && (
                      <span
                        className={`inline-flex items-center gap-1 font-mono font-semibold tabular-nums ${
                          isExpired ? 'text-[#991B1B]' : 'text-[#92400E]'
                        }`}
                      >
                        <Clock className="w-3.5 h-3.5" />
                        {isExpired ? 'Kedaluwarsa' : formatCountdown(remainingMs)}
                      </span>
                    )}
                  </div>

                  {!isExpired ? (
                    qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt={`QRIS Pembayaran ${createdOrder.orderId}`}
                        className="w-56 h-56 rounded-xl bg-white p-2 border border-[#E8DFF5]"
                      />
                    ) : createdOrder.qrImageUrl ? (
                      <img
                        src={createdOrder.qrImageUrl}
                        alt={`QRIS Pembayaran ${createdOrder.orderId}`}
                        referrerPolicy="no-referrer"
                        className="w-56 h-56 rounded-xl bg-white p-2 border border-[#E8DFF5] object-contain"
                      />
                    ) : (
                      <div className="w-56 h-56 rounded-xl bg-white border border-[#E8DFF5] flex items-center justify-center text-xs text-[#625874] px-4">
                        Kode QR sedang disiapkan...
                      </div>
                    )
                  ) : (
                    <div className="w-full rounded-xl bg-[#FEE2E2] border border-[#FECACA] p-4 text-xs text-[#991B1B]">
                      Waktu pembayaran QRIS telah habis. Tekan Cek Status Pembayaran untuk memastikan
                      atau buat pesanan baru.
                    </div>
                  )}

                  <div className="space-y-0.5">
                    <p className="text-xs text-[#625874]">Nominal Exact Bayar</p>
                    <p className="font-mono text-2xl font-bold text-[#7C5CBF] tabular-nums">
                      {formatIDR(createdOrder.price)}
                    </p>
                    <p className="font-mono text-[11px] text-[#877D99] tabular-nums">
                      ≈ {formatMYR(createdOrder.price)} (MYR)
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleRecheckPayment()}
                    disabled={checkingPayment}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-[#E8DFF5] bg-white text-sm font-medium text-[#543991] hover:bg-[#F3EFFA] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 ${checkingPayment ? 'animate-spin' : ''}`} />
                    {checkingPayment ? 'Memeriksa...' : 'Cek Status Pembayaran'}
                  </button>

                  {paymentCheckMessage && (
                    <p className="text-xs text-[#403652]">{paymentCheckMessage}</p>
                  )}
                </div>
              )}

              {/* Cancelled notice */}
              {createdOrder.status === 'Cancelled' && (
                <div className="rounded-xl bg-[#FEE2E2] border border-[#FECACA] p-4 text-xs text-[#991B1B] flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Pesanan ini dibatalkan atau pembayaran QRIS telah kedaluwarsa. Silakan tutup
                    dan buat pesanan baru jika ingin melanjutkan.
                  </span>
                </div>
              )}

              {/* Order Summary */}
              <div className="space-y-2 text-sm">
                <div className="flex justify-between py-2 border-b border-[#E8DFF5]">
                  <span className="text-[#625874]">Username Roblox</span>
                  <span className="font-medium text-[#221B30]">@{createdOrder.username}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#E8DFF5]">
                  <span className="text-[#625874]">Jumlah Robux</span>
                  <span className="font-medium text-[#221B30] tabular-nums">
                    {createdOrder.robux.toLocaleString('id-ID')} Robux
                  </span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="text-[#625874]">Total Pembayaran</span>
                  <span className="font-mono font-semibold text-[#221B30] tabular-nums">
                    {formatIDR(createdOrder.price)}
                  </span>
                </div>
              </div>

              {/* Post-payment / Fast-track WA button */}
              <div className="space-y-2 pt-1">
                {createdOrder.status === 'Paid' ? (
                  <>
                    <a
                      href={buildPaymentProofWaUrl({
                        adminPhone: adminWhatsapp,
                        orderId: createdOrder.orderId,
                        username: createdOrder.username,
                        robux: createdOrder.robux,
                        price: createdOrder.price,
                        operationalNotice: createdOrder.operationalNotice || scheduleNotice.message,
                        storeName,
                      })}
                      onClick={() => {
                        clearRedirectTimers();
                        markPaidWaRedirected(createdOrder.orderId);
                        redirectTriggeredForRef.current = createdOrder.orderId;
                        setRedirectCountdown(null);
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#16A34A] text-white text-sm sm:text-base font-bold hover:bg-[#15803D] transition-colors text-center"
                    >
                      <MessageCircle className="w-5 h-5 shrink-0" />
                      <span>Kirim Bukti Pembayaran ke WhatsApp (wajib)</span>
                    </a>
                    <p className="text-xs text-center font-semibold text-[#166534]">
                      Pesanan diproses setelah bukti dikirim.
                    </p>
                  </>
                ) : (
                  <>
                    <a
                      href={buildFastTrackWaUrl({
                        adminPhone: adminWhatsapp,
                        orderId: createdOrder.orderId,
                        username: createdOrder.username,
                        robux: createdOrder.robux,
                        price: createdOrder.price,
                        storeName,
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] transition-colors"
                    >
                      <MessageCircle className="w-4 h-4" />
                      Chat WA agar lebih cepat (jika admin aktif)
                      <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                    </a>
                    <p className="text-xs text-center text-[#625874]">
                      {isPaidOrFurther
                        ? 'Status diperbarui real-time. Kamu juga bisa pantau kapan saja lewat menu Cek Pesanan.'
                        : 'Status berubah otomatis ke Sudah Dibayar setelah QRIS terverifikasi.'}
                    </p>
                  </>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Summary Strip */}
              <div className="flex items-baseline justify-between pb-4 border-b border-[#E8DFF5]">
                <div>
                  <p className="text-xs text-[#625874]">Paket dipilih</p>
                  <p className="font-display text-lg font-semibold text-[#221B30] tabular-nums">
                    {product.robux.toLocaleString('id-ID')} Robux
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-[#625874]">Harga terbaru</p>
                  <p className="font-mono text-xl font-semibold text-[#7C5CBF] tabular-nums">
                    {formatIDR(product.price)}
                  </p>
                  <p className="font-mono text-[11px] text-[#877D99] tabular-nums">
                    ≈ {formatMYR(product.price)} (MYR)
                  </p>
                </div>
              </div>

              {!storeIsOpen && (
                <div className="flex items-start gap-2.5 rounded-xl bg-[#FEF3C7] p-3.5 text-xs text-[#92400E]">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Toko saat ini sedang tutup sementara. Pemesanan baru tidak dapat dikirim sampai
                    toko dibuka kembali.
                  </span>
                </div>
              )}

              <div>
                <label
                  htmlFor="roblox-username"
                  className="block text-sm font-medium text-[#221B30] mb-1.5"
                >
                  Username Roblox
                </label>
                <div className="flex gap-2">
                  <input
                    id="roblox-username"
                    type="text"
                    required
                    value={username}
                    onChange={(e) => handleUsernameChange(e.target.value)}
                    placeholder="Contoh: Roblox"
                    maxLength={20}
                    autoComplete="off"
                    className="flex-1 min-w-0 px-4 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm text-[#221B30] placeholder:text-[#877D99] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
                  />
                  <button
                    type="button"
                    onClick={() => void fetchRobloxProfile(username)}
                    disabled={lookupLoading || username.trim().length < 3}
                    className="px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-white text-xs font-medium text-[#543991] hover:bg-[#F3EFFA] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {lookupLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      'Cek Profil'
                    )}
                  </button>
                </div>

                {/* Live Roblox Profile Preview Card */}
                {lookupLoading && (
                  <div className="mt-2.5 flex items-center gap-2.5 rounded-xl bg-[#FAF9FC] border border-[#E8DFF5] px-3.5 py-2.5 text-xs text-[#625874]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#7C5CBF]" />
                    <span>Membaca profil langsung dari server Roblox...</span>
                  </div>
                )}

                {!lookupLoading &&
                  robloxProfile?.exists &&
                  robloxProfile.queriedUsername?.toLowerCase() === cleanDirectUsername.toLowerCase() && (
                    <div className="mt-2.5 flex items-center gap-3.5 rounded-xl bg-[#F3EFFA] border border-[#E0D4F2] p-3">
                      <div className="w-12 h-12 rounded-xl overflow-hidden bg-white border border-[#E8DFF5] shrink-0 flex items-center justify-center">
                        {robloxProfile.avatarUrl && !avatarFailed ? (
                          <img
                            src={robloxProfile.avatarUrl}
                            alt={`Avatar Roblox ${robloxProfile.username}`}
                            referrerPolicy="no-referrer"
                            onError={() => setAvatarFailed(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <UserIcon className="w-6 h-6 text-[#7C5CBF]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-semibold text-[#221B30] truncate">
                            {robloxProfile.displayName}
                          </p>
                          {robloxProfile.hasVerifiedBadge && (
                            <BadgeCheck
                              className="w-4 h-4 text-[#7C5CBF] shrink-0"
                              aria-label="Akun Roblox terverifikasi"
                            />
                          )}
                        </div>
                        <p className="text-xs font-mono text-[#625874] truncate">
                          @{robloxProfile.username}
                        </p>
                      </div>
                      <span className="text-[11px] font-medium text-[#166534] bg-[#DCFCE7] px-2 py-0.5 rounded-md shrink-0">
                        Ditemukan
                      </span>
                    </div>
                  )}

                {!lookupLoading &&
                  robloxProfile &&
                  !robloxProfile.exists &&
                  robloxProfile.queriedUsername?.toLowerCase() === cleanDirectUsername.toLowerCase() &&
                  robloxProfile.error && (
                    <div
                      className={`mt-2 rounded-xl px-3.5 py-2.5 text-xs space-y-2 ${
                        robloxProfile.errorType === 'NOT_FOUND' ||
                        robloxProfile.errorType === 'INVALID_FORMAT'
                          ? 'bg-[#FEE2E2] text-[#991B1B] border border-[#FECACA]'
                          : 'bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A]'
                      }`}
                    >
                      <p>{robloxProfile.error}</p>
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
                            Saya sudah memastikan username <strong>@{cleanDirectUsername}</strong>{' '}
                            benar dan siap bertanggung jawab jika salah ketik.
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                <p className="text-xs text-[#625874] mt-1.5">
                  Pastikan memakai Username (@), bukan Display Name.
                </p>
              </div>

              <div>
                <label
                  htmlFor="customer-whatsapp"
                  className="block text-sm font-medium text-[#221B30] mb-1.5"
                >
                  Nomor WhatsApp
                </label>
                <input
                  id="customer-whatsapp"
                  type="tel"
                  required
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder="Contoh: 081234567890"
                  maxLength={20}
                  className="w-full px-4 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm text-[#221B30] placeholder:text-[#877D99] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
                />
                <p className="text-xs text-[#625874] mt-1.5">
                  Nomor kamu disimpan aman dan hanya dapat dilihat oleh admin {storeName}.
                </p>
              </div>

              <div>
                <label
                  htmlFor="promo-code"
                  className="block text-sm font-medium text-[#221B30] mb-1.5"
                >
                  Kode Promo (opsional)
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Tag className="w-4 h-4 text-[#877D99] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="promo-code"
                      type="text"
                      value={promoInput}
                      onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                      placeholder="Contoh: ARMETT10"
                      maxLength={24}
                      autoComplete="off"
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono uppercase text-[#221B30] placeholder:text-[#877D99] placeholder:normal-case placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleApplyPromo}
                    disabled={promoLoading}
                    className="px-4 py-2.5 rounded-xl border border-[#E8DFF5] bg-white text-xs font-medium text-[#543991] hover:bg-[#F3EFFA] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {promoLoading ? 'Cek...' : 'Pakai'}
                  </button>
                </div>
                {appliedPromo && discountAmount > 0 && (
                  <p className="mt-1.5 text-xs text-[#166534]">
                    Promo <span className="font-mono font-semibold">{appliedPromo.code}</span>{' '}
                    aktif — hemat {formatIDR(discountAmount)} (≈ {formatMYR(discountAmount)}).
                  </p>
                )}
                {promoError && <p className="mt-1.5 text-xs text-[#991B1B]">{promoError}</p>}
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
                <div className="space-y-0.5">
                  <p className="font-medium">{scheduleNotice.message}</p>
                  <p className="text-[11px] opacity-80">
                    Pesanan tetap diterima 24 jam · Waktu sekarang: {scheduleNotice.wibTime}
                  </p>
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-xl bg-[#FEE2E2] p-3 text-xs text-[#991B1B]">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="pt-2 space-y-2.5">
                {discountAmount > 0 && (
                  <div className="flex items-center justify-between text-xs text-[#625874]">
                    <span>Diskon ({appliedPromo?.code})</span>
                    <span className="font-mono text-[#166534] tabular-nums">
                      -{formatIDR(discountAmount)} (≈ -{formatMYR(discountAmount)})
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[#625874]">Total otomatis</span>
                  <div className="text-right">
                    <span className="font-mono font-semibold text-[#221B30] tabular-nums block">
                      {formatIDR(finalPrice)}
                    </span>
                    <span className="font-mono text-[11px] text-[#877D99] tabular-nums">
                      ≈ {formatMYR(finalPrice)} (MYR)
                    </span>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submitting || !storeIsOpen}
                  className="w-full inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <QrCode className="w-4 h-4" />
                  {submitting ? 'Membuat QRIS...' : 'Bayar Otomatis via QRIS'}
                </button>
                <a
                  href={directWaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-[#E8DFF5] bg-white text-[#403652] text-sm font-medium hover:bg-[#F3EFFA] transition-colors"
                >
                  <MessageCircle className="w-4 h-4 text-[#7C5CBF]" />
                  Atau Order Manual via WhatsApp
                </a>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
