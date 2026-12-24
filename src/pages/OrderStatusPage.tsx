import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  MessageCircle,
  QrCode,
  RefreshCw,
  Search,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  db,
  requestNotificationPermission,
  showBrowserNotification,
  supportsBrowserNotifications,
} from '../lib/firebase';
import {
  BRAND_NAME,
  DEFAULT_STORE_SETTINGS,
  OrderRecord,
  OrderStatus,
  StoreSettings,
} from '../types/store';
import {
  buildOrderWhatsAppUrl,
  formatIDR,
  formatMYR,
  formatTimestamp,
  getStatusLabel,
  getStatusStyle,
} from '../utils/format';
import {
  buildFastTrackWaUrl,
  buildPaymentProofWaUrl,
  getOperationalScheduleNotice,
  hasPaidWaRedirected,
  markPaidWaRedirected,
} from '../utils/operationalHours';
import { subscribeCurrentDeviceToWebPush } from '../utils/webPushClient';
import { usePageMeta } from '../hooks/usePageMeta';

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function OrderStatusPage() {
  usePageMeta({ title: 'Status Pesanan — ArmettStore', noindex: true });
  const { orderId: routeOrderId } = useParams<{ orderId?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const navOperationalNotice =
    (location.state as { operationalNotice?: string } | null)?.operationalNotice || '';

  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [inputCode, setInputCode] = useState(routeOrderId ? routeOrderId.toUpperCase() : '');
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(Boolean(routeOrderId));
  const [notFound, setNotFound] = useState(false);
  const [copied, setCopied] = useState(false);

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [checkMsg, setCheckMsg] = useState<string | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>(
    supportsBrowserNotifications() ? Notification.permission : 'unsupported'
  );

  const [redirectCountdown, setRedirectCountdown] = useState<number | null>(null);
  const prevStatusRef = useRef<string | null>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const redirectIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const redirectTriggeredForRef = useRef<string | null>(null);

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

  // Sync input code with route param
  useEffect(() => {
    setInputCode(routeOrderId ? routeOrderId.toUpperCase() : '');
  }, [routeOrderId]);

  // Live store settings
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'store'),
      (snap) => {
        if (snap.exists()) {
          setSettings({ ...DEFAULT_STORE_SETTINGS, ...(snap.data() as Partial<StoreSettings>) });
        }
      },
      () => {}
    );
    return () => unsub();
  }, []);

  // Real-time Firestore listener for /pesanan/:orderId
  useEffect(() => {
    if (!routeOrderId) {
      setOrder(null);
      setNotFound(false);
      setLoading(false);
      setCheckMsg(null);
      prevStatusRef.current = null;
      return;
    }

    const cleanId = routeOrderId.trim().toUpperCase();
    if (!/^[A-Z0-9-]{8,32}$/.test(cleanId)) {
      setOrder(null);
      setNotFound(true);
      setLoading(false);
      return;
    }

    setLoading(true);
    setNotFound(false);
    setCheckMsg(null);
    prevStatusRef.current = null;

    const unsubOrder = onSnapshot(
      doc(db, 'orders', cleanId),
      (snap) => {
        setLoading(false);
        if (!snap.exists()) {
          setOrder(null);
          setNotFound(true);
          return;
        }
        const data = { id: snap.id, ...snap.data() } as OrderRecord;
        try {
          localStorage.setItem('irmastore_last_order', data.orderId);
        } catch {
          // Ignore storage errors
        }
        if (prevStatusRef.current && prevStatusRef.current !== data.status) {
          void showBrowserNotification(
            `Status Pesanan ${data.orderId}`,
            `Status berubah menjadi: ${getStatusLabel(data.status)}`,
            {
              url: `/pesanan/${encodeURIComponent(data.orderId)}`,
              tag: `order-status-${data.orderId}-${data.status}`,
              playSound: true,
            }
          );
        }
        prevStatusRef.current = data.status;
        setOrder(data);
        setNotFound(false);
      },
      () => {
        setLoading(false);
        setOrder(null);
        setNotFound(true);
      }
    );

    return () => {
      unsubOrder();
    };
  }, [routeOrderId]);

  // Generate QR code image locally from qrString
  useEffect(() => {
    let active = true;
    if (!order || order.status !== 'Pending' || !order.qrString) {
      setQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(order.qrString, {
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
  }, [order?.status, order?.qrString]);

  // Live countdown timer for QRIS expiry
  useEffect(() => {
    if (!order || order.status !== 'Pending' || !order.paymentExpiryAt) {
      setRemainingMs(0);
      return;
    }
    const expiryMs = new Date(order.paymentExpiryAt).getTime();
    if (!Number.isFinite(expiryMs)) {
      setRemainingMs(0);
      return;
    }
    const tick = () => {
      setRemainingMs(Math.max(0, expiryMs - Date.now()));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [order?.status, order?.paymentExpiryAt]);

  const storeName =
    !settings.storeName ||
    settings.storeName === 'IrmaStore' ||
    settings.storeName === 'ArmetStore'
      ? BRAND_NAME
      : settings.storeName;
  const adminWhatsapp = settings.whatsappNumber;
  const openHour = settings.openHour ?? 7;
  const closeHour = settings.closeHour ?? 22;

  const latestWaParamsRef = useRef({
    adminWhatsapp,
    storeName,
    openHour,
    closeHour,
    navOperationalNotice,
    username: order?.robloxUsername ?? '',
    robux: order?.robux ?? 0,
    price: order?.price ?? 0,
  });
  latestWaParamsRef.current = {
    adminWhatsapp,
    storeName,
    openHour,
    closeHour,
    navOperationalNotice,
    username: order?.robloxUsername ?? '',
    robux: order?.robux ?? 0,
    price: order?.price ?? 0,
  };

  // Auto-redirect once to admin WhatsApp 3 seconds after order first becomes Paid
  useEffect(() => {
    if (!order?.orderId || order.status !== 'Paid') {
      clearRedirectTimers();
      setRedirectCountdown(null);
      return;
    }

    const orderId = order.orderId;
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
        latest.navOperationalNotice ||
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
  }, [order?.orderId, order?.status]);

  useEffect(() => {
    return () => {
      clearRedirectTimers();
    };
  }, []);

  const scheduleNotice = getOperationalScheduleNotice(new Date(), { openHour, closeHour });
  const effectiveOperationalNotice = navOperationalNotice || scheduleNotice.message;

  const hasExpiryTimestamp = Boolean(
    order?.paymentExpiryAt && Number.isFinite(new Date(order.paymentExpiryAt).getTime())
  );
  const isQrExpired = Boolean(
    order && order.status === 'Pending' && hasExpiryTimestamp && remainingMs <= 0
  );
  const isPaidOrFurther = Boolean(
    order &&
      (order.status === 'Paid' || order.status === 'Processing' || order.status === 'Completed')
  );

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = inputCode.trim().toUpperCase();
    if (!clean) return;
    navigate(`/pesanan/${encodeURIComponent(clean)}`);
  };

  useEffect(() => {
    if (notifPerm === 'granted') {
      void subscribeCurrentDeviceToWebPush();
    }
  }, [notifPerm]);

  const handleEnableNotifications = async () => {
    const res = await requestNotificationPermission();
    setNotifPerm(res);
    if (res === 'granted') {
      void subscribeCurrentDeviceToWebPush();
    }
  };

  const handleCopyOrderId = async () => {
    if (!order) return;
    try {
      await navigator.clipboard.writeText(order.orderId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleRecheckPayment = async () => {
    if (!order) return;
    setCheckingPayment(true);
    setCheckMsg(null);
    try {
      const res = await fetch(`/api/payment/status?orderId=${encodeURIComponent(order.orderId)}`);
      const data = (await res.json()) as { status?: OrderStatus; error?: string };
      if (!res.ok) {
        setCheckMsg(data.error || 'Gagal memeriksa status pembayaran.');
        return;
      }
      if (data.status === 'Paid' || data.status === 'Processing' || data.status === 'Completed') {
        setCheckMsg('Pembayaran berhasil dikonfirmasi!');
      } else if (data.status === 'Cancelled') {
        setCheckMsg('Pembayaran telah kedaluwarsa atau dibatalkan.');
      } else {
        setCheckMsg(
          'Pembayaran masih menunggu. Jika sudah scan, tunggu beberapa detik lalu cek ulang.'
        );
      }
    } catch {
      setCheckMsg('Tidak dapat memeriksa status saat ini. Coba lagi sebentar.');
    } finally {
      setCheckingPayment(false);
    }
  };

  const searchForm = (
    <form onSubmit={handleSearch} className="flex gap-2">
      <input
        type="text"
        value={inputCode}
        onChange={(e) => setInputCode(e.target.value.toUpperCase())}
        placeholder="Order ID (cth: ARM-261220-AB12C)"
        className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-white text-base sm:text-sm font-mono text-[#221B30] placeholder:text-[#877D99] placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
      />
      <button
        type="submit"
        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] transition-colors shrink-0 cursor-pointer"
      >
        <Search className="w-4 h-4" />
        <span>Cari</span>
      </button>
    </form>
  );

  return (
    <div className="min-h-screen bg-[#FAF9FC] text-[#221B30] flex flex-col">
      {/* Mobile-first sticky top bar */}
      <header className="sticky top-0 z-40 bg-[#FAF9FC]/95 backdrop-blur-md border-b border-[#E8DFF5]">
        <div className="max-w-lg mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#403652] hover:text-[#221B30] py-1.5 pr-2 -ml-1 rounded-lg hover:bg-[#F3EFFA] transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Beranda</span>
          </Link>
          <p className="font-display text-sm sm:text-base font-bold text-[#221B30] truncate">
            Status Pesanan
          </p>
          <div className="w-16 shrink-0" aria-hidden="true" />
        </div>
      </header>

      <main className="flex-1 w-full max-w-lg mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-4">
        {/* Show search form prominently when on /pesanan or when order isn't found */}
        {(!routeOrderId || notFound) && (
          <div className="bg-white border border-[#E8DFF5] rounded-2xl p-4 sm:p-5 space-y-3">
            <div>
              <h1 className="font-display text-lg font-bold text-[#221B30]">Cek Status Pesanan</h1>
              <p className="text-xs text-[#625874] mt-0.5 leading-relaxed">
                Masukkan Order ID unik untuk melihat kode QRIS, status terbaru, atau mengirim bukti
                pembayaran.
              </p>
            </div>
            {searchForm}
          </div>
        )}

        {notifPerm === 'default' && (
          <button
            type="button"
            onClick={() => void handleEnableNotifications()}
            className="w-full min-h-[40px] flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#F3EFFA] text-[#543991] text-xs font-medium hover:bg-[#E8DFF5] transition-colors cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5 shrink-0" />
            <span>Aktifkan notifikasi browser untuk perubahan status</span>
          </button>
        )}

        {loading && (
          <div className="bg-white border border-[#E8DFF5] rounded-2xl p-10 text-center text-sm text-[#625874]">
            Memeriksa status pesanan...
          </div>
        )}

        {!loading && routeOrderId && notFound && (
          <div className="bg-white border border-[#E8DFF5] rounded-2xl p-6 text-center space-y-2">
            <p className="text-sm font-semibold text-[#221B30]">Pesanan tidak ditemukan</p>
            <p className="text-xs text-[#625874] leading-relaxed">
              Pastikan Order ID{' '}
              <span className="font-mono font-semibold text-[#221B30]">
                {routeOrderId.toUpperCase()}
              </span>{' '}
              sesuai dengan kode unik saat kamu membuat pesanan.
            </p>
          </div>
        )}

        {!loading && order && (
          <div className="space-y-4">
            {/* Order ID + Live Status Header Card */}
            <div className="rounded-2xl bg-[#F3EFFA] border border-[#E8DFF5] p-4 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-[#625874]">Order ID Unik</span>
                <button
                  type="button"
                  onClick={() => void handleCopyOrderId()}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7C5CBF] hover:text-[#543991] cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Tersalin' : 'Salin Kode'}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h1 className="font-mono text-base sm:text-lg font-bold text-[#221B30] tracking-wide break-all">
                  {order.orderId}
                </h1>
                <span
                  className={`inline-block text-xs font-medium px-2.5 py-1 rounded-md shrink-0 ${getStatusStyle(
                    order.status
                  )}`}
                >
                  {getStatusLabel(order.status)}
                </span>
              </div>
            </div>

            {/* Paid / Processing / Completed Success Banner + WIB Operational Hours */}
            {isPaidOrFurther && (
              <div className="rounded-2xl bg-[#DCFCE7] border border-[#BBF7D0] p-4">
                <div className="flex items-start gap-2.5 text-[#14532D]">
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-[#166534]" />
                  <div className="space-y-1 text-xs min-w-0">
                    <p className="text-sm font-semibold">Pembayaran QRIS berhasil diterima!</p>
                    <p className="leading-relaxed">{effectiveOperationalNotice}</p>
                    {order.status === 'Paid' && redirectCountdown !== null && (
                      <p className="font-semibold text-[#166534] pt-0.5">
                        Mengarahkan otomatis ke WhatsApp admin dalam {redirectCountdown} detik...
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Primary WhatsApp CTA right under Paid banner for instant thumb reach on mobile */}
            {order.status === 'Paid' && (
              <div className="space-y-2">
                <a
                  href={buildPaymentProofWaUrl({
                    adminPhone: adminWhatsapp,
                    orderId: order.orderId,
                    username: order.robloxUsername,
                    robux: order.robux,
                    price: order.price,
                    promoCode: order.promoCode,
                    discountAmount: order.discountAmount,
                    operationalNotice: effectiveOperationalNotice,
                    storeName,
                  })}
                  onClick={() => {
                    clearRedirectTimers();
                    markPaidWaRedirected(order.orderId);
                    redirectTriggeredForRef.current = order.orderId;
                    setRedirectCountdown(null);
                  }}
                  className="w-full min-h-[52px] inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#16A34A] text-white text-sm sm:text-base font-bold hover:bg-[#15803D] transition-colors text-center shadow-xs"
                >
                  <MessageCircle className="w-5 h-5 shrink-0" />
                  <span>Kirim Bukti Pembayaran ke WhatsApp (wajib)</span>
                </a>
                <p className="text-xs text-center font-semibold text-[#166534]">
                  Pesanan diproses setelah bukti dikirim.
                </p>
              </div>
            )}

            {/* Pending Payment Card: show QR only if order has QR data; otherwise show direct WA confirmation */}
            {order.status === 'Pending' && (order.qrString || order.qrImageUrl) ? (
              <div className="rounded-2xl border border-[#E8DFF5] bg-white p-4 sm:p-5 flex flex-col items-center text-center space-y-3">
                <div className="w-full flex items-center justify-between gap-2 text-xs text-[#625874]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#221B30] min-w-0 truncate">
                    <QrCode className="w-4 h-4 text-[#7C5CBF] shrink-0" />
                    <span className="truncate">QRIS E-Wallet & M-Banking</span>
                  </span>
                  {hasExpiryTimestamp && (
                    <span
                      className={`inline-flex items-center gap-1 font-mono font-semibold tabular-nums shrink-0 ${
                        isQrExpired ? 'text-[#991B1B]' : 'text-[#92400E]'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      {isQrExpired ? 'Kedaluwarsa' : formatCountdown(remainingMs)}
                    </span>
                  )}
                </div>

                {!isQrExpired ? (
                  qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`QRIS Pembayaran ${order.orderId}`}
                      className="w-56 max-w-full aspect-square rounded-xl bg-white p-2 border border-[#E8DFF5]"
                    />
                  ) : (
                    <img
                      src={order.qrImageUrl || ''}
                      alt={`QRIS Pembayaran ${order.orderId}`}
                      referrerPolicy="no-referrer"
                      className="w-56 max-w-full aspect-square rounded-xl bg-white p-2 border border-[#E8DFF5] object-contain"
                    />
                  )
                ) : (
                  <div className="w-full rounded-xl bg-[#FEE2E2] border border-[#FECACA] p-4 text-xs text-[#991B1B] leading-relaxed">
                    Waktu pembayaran QRIS telah habis. Tekan Cek Status Pembayaran untuk memastikan
                    atau buat pesanan baru.
                  </div>
                )}

                <div className="space-y-0.5">
                  <p className="text-xs text-[#625874]">Nominal Exact Bayar</p>
                  <p className="font-mono text-2xl font-bold text-[#7C5CBF] tabular-nums">
                    {formatIDR(order.price)}
                  </p>
                  <p className="font-mono text-[11px] text-[#877D99] tabular-nums">
                    ≈ {formatMYR(order.price)} (MYR)
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void handleRecheckPayment()}
                  disabled={checkingPayment}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-medium text-[#543991] hover:bg-[#F3EFFA] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${checkingPayment ? 'animate-spin' : ''}`} />
                  {checkingPayment ? 'Memeriksa...' : 'Cek Status Pembayaran'}
                </button>

                {checkMsg && <p className="text-xs text-[#403652] leading-relaxed">{checkMsg}</p>}
              </div>
            ) : order.status === 'Pending' ? (
              <div className="space-y-2">
                <a
                  href={buildOrderWhatsAppUrl({
                    adminPhone: adminWhatsapp,
                    username: order.robloxUsername,
                    robux: order.robux,
                    price: order.price,
                    orderId: order.orderId,
                    promoCode: order.promoCode,
                    discountAmount: order.discountAmount,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[52px] inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#16A34A] text-white text-sm sm:text-base font-bold hover:bg-[#15803D] transition-colors text-center shadow-xs"
                >
                  <MessageCircle className="w-5 h-5 shrink-0" />
                  <span>Konfirmasi & Bayar via WhatsApp Admin</span>
                </a>
                <p className="text-xs text-center text-[#625874] leading-relaxed">
                  Pesanan sudah tercatat di sistem. Kirim pesan WhatsApp di atas ke admin untuk
                  instruksi pembayaran.
                </p>
              </div>
            ) : null}

            {/* Cancelled Notice */}
            {order.status === 'Cancelled' && (
              <div className="rounded-2xl bg-[#FEE2E2] border border-[#FECACA] p-4 text-xs text-[#991B1B] flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">
                  Pesanan ini dibatalkan atau pembayaran QRIS telah kedaluwarsa. Silakan kembali ke
                  beranda dan buat pesanan baru jika ingin melanjutkan.
                </span>
              </div>
            )}

            {/* Operational notice for Pending orders */}
            {order.status === 'Pending' && (
              <div
                className={`flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs border ${
                  scheduleNotice.state === 'active'
                    ? 'bg-white border-[#E8DFF5] text-[#403652]'
                    : 'bg-[#FEF3C7] border-[#FDE68A] text-[#92400E]'
                }`}
              >
                <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{effectiveOperationalNotice}</p>
              </div>
            )}

            {/* Order Details Summary */}
            <div className="rounded-2xl bg-white border border-[#E8DFF5] p-4 sm:p-5 space-y-2.5 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-[#625874] shrink-0">Username Roblox</span>
                <span className="font-medium text-[#221B30] truncate">@{order.robloxUsername}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#625874] shrink-0">Paket</span>
                <span className="font-medium text-[#221B30] tabular-nums">
                  {order.robux.toLocaleString('id-ID')} Robux
                </span>
              </div>
              {Boolean(order.discountAmount && order.discountAmount > 0) && (
                <>
                  <div className="flex justify-between gap-3">
                    <span className="text-[#625874] shrink-0">Harga asli</span>
                    <span className="font-mono text-[#877D99] line-through tabular-nums">
                      {formatIDR(order.price + (order.discountAmount || 0))}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-[#625874] shrink-0">
                      Diskon ({order.promoCode === 'flash-sale' ? 'Diskon Cepat' : order.promoCode || 'Promo'})
                    </span>
                    <span className="font-mono font-medium text-[#166534] tabular-nums">
                      -{formatIDR(order.discountAmount || 0)}
                    </span>
                  </div>
                </>
              )}
              <div className="flex justify-between gap-3">
                <span className="text-[#625874] shrink-0">Total</span>
                <span className="font-mono font-semibold text-[#221B30] tabular-nums">
                  {formatIDR(order.price)}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#625874] shrink-0">WhatsApp</span>
                <span className="font-mono text-xs text-[#403652] truncate">
                  {order.maskedWhatsapp}
                </span>
              </div>

              {order.adminNote && (
                <div className="pt-3 border-t border-[#E8DFF5]">
                  <p className="text-xs text-[#625874] mb-1">Catatan dari Admin</p>
                  <p className="text-sm text-[#221B30] leading-relaxed">{order.adminNote}</p>
                </div>
              )}

              <p className="text-xs text-[#877D99] pt-1">
                Diperbarui: {formatTimestamp(order.updatedAt)}
              </p>
            </div>

            {/* Status History */}
            <div className="rounded-2xl bg-white border border-[#E8DFF5] p-4 space-y-2 text-xs">
              <p className="font-medium text-[#625874]">Riwayat Status</p>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#221B30]">Pesanan Dibuat</span>
                <span className="text-[#877D99] text-right">{formatTimestamp(order.createdAt)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E8DFF5]">
                <span className="font-semibold text-[#221B30]">
                  Terkini: {getStatusLabel(order.status)}
                </span>
                <span className="text-[#877D99] text-right">{formatTimestamp(order.updatedAt)}</span>
              </div>
            </div>

            {/* Fast-track WA button for QR Pending, Processing, Completed, or Cancelled orders */}
            {order.status !== 'Paid' &&
              (order.status !== 'Pending' || Boolean(order.qrString || order.qrImageUrl)) && (
                <div className="space-y-2">
                  <a
                    href={buildFastTrackWaUrl({
                      adminPhone: adminWhatsapp,
                      orderId: order.orderId,
                      username: order.robloxUsername,
                      robux: order.robux,
                      price: order.price,
                      promoCode: order.promoCode,
                      discountAmount: order.discountAmount,
                      storeName,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#F3EFFA] text-[#543991] text-sm font-medium hover:bg-[#E8DFF5] transition-colors text-center"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>Chat WA agar lebih cepat (jika admin aktif)</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-80" />
                  </a>
                  <p className="text-xs text-center text-[#625874]">
                    {isPaidOrFurther
                      ? 'Status diperbarui real-time. Simpan tautan halaman ini untuk memantau kapan saja.'
                      : 'Status berubah otomatis setelah pembayaran terverifikasi.'}
                  </p>
                </div>
              )}

            {/* Compact Order ID switcher at bottom so users can look up another order */}
            <div className="pt-2">
              <p className="text-xs text-[#625874] mb-2">Cek Order ID lain</p>
              {searchForm}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
