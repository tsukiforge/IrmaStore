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
  Download,
  ExternalLink,
  Globe,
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
  formatWhatsappForUrl,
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
import {
  formatWibDateTime,
  isOrderPubliclyExpired,
  publicUntilToMs,
  readSavedOrders,
  removeOrderEntry,
  SavedOrderEntry,
  saveOrderEntry,
} from '../utils/orderExpiry';
import { saveOrderReceipt } from '../utils/orderReceipt';
import { subscribeCurrentDeviceToWebPush } from '../utils/webPushClient';
import { usePageMeta } from '../hooks/usePageMeta';
import { useLanguage } from '../i18n/LanguageContext';

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function OrderStatusPage() {
  const { lang, toggleLang } = useLanguage();
  const isEn = lang === 'en';
  usePageMeta({
    title: isEn ? 'Order Status — ArmettStore' : 'Status Pesanan — ArmettStore',
    noindex: true,
  });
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
  const [savedOrders, setSavedOrders] = useState<SavedOrderEntry[]>(() => readSavedOrders());
  const [savingReceipt, setSavingReceipt] = useState(false);
  const [receiptFeedback, setReceiptFeedback] = useState<string | null>(null);
  const [showReceiptPrompt, setShowReceiptPrompt] = useState(false);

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

  // Auto-prune saved orders older than 24h whenever the status page loads or route changes
  useEffect(() => {
    setSavedOrders(readSavedOrders());
  }, [routeOrderId]);

  // Real-time Firestore listener for /pesanan/:orderId
  useEffect(() => {
    if (!routeOrderId) {
      setOrder(null);
      setNotFound(false);
      setLoading(false);
      setCheckMsg(null);
      setShowReceiptPrompt(false);
      setReceiptFeedback(null);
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
    setShowReceiptPrompt(false);
    setReceiptFeedback(null);
    prevStatusRef.current = null;

    const unsubOrder = onSnapshot(
      doc(db, 'orders', cleanId),
      (snap) => {
        setLoading(false);
        if (!snap.exists()) {
          setOrder(null);
          setNotFound(true);
          setSavedOrders(removeOrderEntry(cleanId));
          return;
        }
        const data = { id: snap.id, ...snap.data() } as OrderRecord;
        if (isOrderPubliclyExpired(data.publicUntil)) {
          setOrder(null);
          setNotFound(true);
          setSavedOrders(removeOrderEntry(cleanId));
          return;
        }
        const untilMs = publicUntilToMs(data.publicUntil);
        if (untilMs !== null) {
          setSavedOrders(saveOrderEntry(data.orderId, untilMs));
        }
        if (prevStatusRef.current && prevStatusRef.current !== data.status) {
          if (data.status === 'Paid' || data.status === 'Completed') {
            setShowReceiptPrompt(true);
          }
          void showBrowserNotification(
            isEn ? `Order Status ${data.orderId}` : `Status Pesanan ${data.orderId}`,
            isEn
              ? `Status updated to: ${getStatusLabel(data.status, 'en')}`
              : `Status berubah menjadi: ${getStatusLabel(data.status, 'id')}`,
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
        setSavedOrders(removeOrderEntry(cleanId));
      }
    );

    return () => {
      unsubOrder();
    };
  }, [routeOrderId, isEn]);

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

  const scheduleNotice = getOperationalScheduleNotice(new Date(), { openHour, closeHour }, lang);
  const waOperationalNotice =
    navOperationalNotice ||
    getOperationalScheduleNotice(new Date(), { openHour, closeHour }, 'id').message;
  const effectiveOperationalNotice = scheduleNotice.message;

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

  const handleSaveReceipt = async () => {
    if (!order || savingReceipt) return;
    setSavingReceipt(true);
    setReceiptFeedback(null);
    try {
      const outcome = await saveOrderReceipt({ order, lang });
      if (outcome === 'shared') {
        setReceiptFeedback(
          isEn ? 'Order receipt ready to share or save.' : 'Bukti pesanan siap dibagikan atau disimpan.'
        );
      } else if (outcome === 'downloaded') {
        setReceiptFeedback(
          isEn
            ? `Saved as armettstore-${order.orderId}.png`
            : `Tersimpan sebagai armettstore-${order.orderId}.png`
        );
      }
    } catch {
      setReceiptFeedback(
        isEn
          ? 'Could not create the receipt image. Please try again.'
          : 'Gagal membuat gambar bukti pesanan. Silakan coba lagi.'
      );
    } finally {
      setSavingReceipt(false);
    }
  };

  const expiredAdminWaUrl = `https://wa.me/${formatWhatsappForUrl(
    adminWhatsapp || '62895406016635'
  )}?text=${encodeURIComponent(
    routeOrderId
      ? `Halo Admin ${storeName}, saya ingin menanyakan pesanan dengan Order ID ${routeOrderId.trim().toUpperCase()}.`
      : `Halo Admin ${storeName}, saya ingin menanyakan detail pesanan saya.`
  )}`;

  const showSaveReceiptBanner = Boolean(
    order && (showReceiptPrompt || order.status === 'Paid' || order.status === 'Completed')
  );
  const publicUntilWibLabel = order?.publicUntil ? formatWibDateTime(order.publicUntil, lang) : '';

  const handleRecheckPayment = async () => {
    if (!order) return;
    setCheckingPayment(true);
    setCheckMsg(null);
    try {
      const res = await fetch(`/api/payment/status?orderId=${encodeURIComponent(order.orderId)}`);
      const data = (await res.json()) as { status?: OrderStatus; error?: string };
      if (!res.ok) {
        setCheckMsg(
          data.error ||
            (isEn ? 'Failed to check payment status.' : 'Gagal memeriksa status pembayaran.')
        );
        return;
      }
      if (data.status === 'Paid' || data.status === 'Processing' || data.status === 'Completed') {
        setCheckMsg(
          isEn ? 'Payment successfully confirmed!' : 'Pembayaran berhasil dikonfirmasi!'
        );
      } else if (data.status === 'Cancelled') {
        setCheckMsg(
          isEn
            ? 'Payment has expired or been cancelled.'
            : 'Pembayaran telah kedaluwarsa atau dibatalkan.'
        );
      } else {
        setCheckMsg(
          isEn
            ? 'Payment is still pending. If you have already scanned QRIS, wait a few seconds and check again.'
            : 'Pembayaran masih menunggu. Jika sudah scan, tunggu beberapa detik lalu cek ulang.'
        );
      }
    } catch {
      setCheckMsg(
        isEn
          ? 'Unable to check status right now. Please try again shortly.'
          : 'Tidak dapat memeriksa status saat ini. Coba lagi sebentar.'
      );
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
        placeholder={isEn ? 'Order ID (e.g. ARM-261220-AB12C)' : 'Order ID (cth: ARM-261220-AB12C)'}
        className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-white text-base sm:text-sm font-accent-mono text-[#221B30] placeholder:text-[#6E6482] placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
      />
      <button
        type="submit"
        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] transition-colors shrink-0 cursor-pointer"
      >
        <Search className="w-4 h-4" />
        <span>{isEn ? 'Find' : 'Cari'}</span>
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
            <span>{isEn ? 'Home' : 'Beranda'}</span>
          </Link>
          <p className="font-display text-sm sm:text-base font-bold text-[#221B30] truncate">
            {isEn ? 'Order Status' : 'Status Pesanan'}
          </p>
          <button
            type="button"
            onClick={toggleLang}
            aria-label={isEn ? 'Ganti bahasa ke Indonesia' : 'Switch language to English'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E8DFF5] bg-white text-[11px] font-semibold text-[#403652] hover:bg-[#F3EFFA] cursor-pointer shrink-0"
          >
            <Globe className="w-3.5 h-3.5 text-[#7C5CBF]" />
            <span>{isEn ? 'ID' : 'EN'}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-lg mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-4">
        {/* Show search form prominently when on /pesanan or when order isn't found / expired */}
        {(!routeOrderId || notFound) && (
          <div className="bg-white border border-[#E8DFF5] rounded-2xl p-4 sm:p-5 space-y-3">
            <div>
              <h1 className="font-display text-lg font-bold text-[#221B30]">
                {isEn ? 'Track Order Status' : 'Cek Status Pesanan'}
              </h1>
              <p className="text-xs text-[#625874] mt-0.5 leading-relaxed">
                {isEn
                  ? 'Enter your unique Order ID to view the latest status (available for 24 hours after the latest status update).'
                  : 'Masukkan Order ID unik untuk melihat status terbaru (tersedia 24 jam setelah status terakhir).'}
              </p>
            </div>
            {searchForm}
            {!routeOrderId && savedOrders.length > 0 && (
              <div className="pt-2 border-t border-[#E8DFF5] space-y-2">
                <p className="text-[11px] font-medium text-[#625874]">
                  {isEn ? 'Recent orders on this device' : 'Pesanan aktif di perangkat ini'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {savedOrders.map((item) => (
                    <Link
                      key={item.orderId}
                      to={`/pesanan/${encodeURIComponent(item.orderId)}`}
                      className="font-accent-mono text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#F3EFFA] text-[#543991] hover:bg-[#E8DFF5] transition-colors"
                    >
                      {item.orderId}
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {notifPerm === 'default' && (
          <button
            type="button"
            onClick={() => void handleEnableNotifications()}
            className="w-full min-h-[40px] flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#F3EFFA] text-[#543991] text-xs font-medium hover:bg-[#E8DFF5] transition-colors cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isEn
                ? 'Enable browser notifications for status updates'
                : 'Aktifkan notifikasi browser untuk perubahan status'}
            </span>
          </button>
        )}

        {loading && (
          <div className="bg-white border border-[#E8DFF5] rounded-2xl p-10 text-center text-sm text-[#625874]">
            {isEn ? 'Checking order status...' : 'Memeriksa status pesanan...'}
          </div>
        )}

        {!loading && routeOrderId && notFound && (
          <div className="bg-white border border-[#E8DFF5] rounded-2xl p-6 text-center space-y-4">
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-[#221B30]">
                {isEn ? 'Order details unavailable' : 'Detail pesanan tidak lagi tersedia'}
              </p>
              <p className="text-xs text-[#625874] leading-relaxed">
                {isEn
                  ? 'Order details are only shown for 24 hours after the last status update. Contact admin with your Order ID if you have any questions.'
                  : 'Detail pesanan hanya ditampilkan 24 jam setelah status terakhir. Hubungi admin dengan Order ID bila ada pertanyaan.'}
              </p>
              <p className="font-accent-mono text-xs font-semibold text-[#403652] pt-1">
                Order ID: {routeOrderId.toUpperCase()}
              </p>
            </div>
            <a
              href={expiredAdminWaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#15803D] text-white text-sm font-semibold hover:bg-[#166534] transition-colors"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>{isEn ? 'Chat Admin' : 'Chat Admin'}</span>
            </a>
          </div>
        )}

        {!loading && order && (
          <div className="space-y-4">
            {/* Order ID + Live Status Header Card */}
            <div className="rounded-2xl bg-[#F3EFFA] border border-[#E8DFF5] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-[#625874]">
                  {isEn ? 'Unique Order ID' : 'Order ID Unik'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyOrderId()}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7C5CBF] hover:text-[#543991] cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? (isEn ? 'Copied' : 'Tersalin') : isEn ? 'Copy Code' : 'Salin Kode'}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h1 className="font-accent-mono text-base sm:text-lg font-bold text-[#221B30] tracking-wide break-all">
                  {order.orderId}
                </h1>
                <span
                  className={`inline-block text-xs font-medium px-2.5 py-1 rounded-md shrink-0 ${getStatusStyle(
                    order.status
                  )}`}
                >
                  {getStatusLabel(order.status, lang)}
                </span>
              </div>
              {publicUntilWibLabel && (
                <p className="text-xs text-[#403652] leading-relaxed pt-1 border-t border-[#E0D4F2]">
                  {isEn
                    ? `This page is available until ${publicUntilWibLabel}. Save your order receipt.`
                    : `Halaman ini tersedia sampai ${publicUntilWibLabel}. Simpan bukti pesananmu.`}
                </p>
              )}
              <button
                type="button"
                onClick={() => void handleSaveReceipt()}
                disabled={savingReceipt}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-white border border-[#E0D4F2] text-[#543991] text-sm font-semibold hover:bg-[#FAF9FC] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>
                  {savingReceipt
                    ? isEn
                      ? 'Preparing image...'
                      : 'Menyiapkan gambar...'
                    : isEn
                      ? 'Save Receipt (Image)'
                      : 'Simpan Bukti (Gambar)'}
                </span>
              </button>
              {receiptFeedback && (
                <p className="text-xs text-[#543991] text-center font-medium">{receiptFeedback}</p>
              )}
            </div>

            {/* Automatic save-receipt banner when status becomes Paid or Completed */}
            {showSaveReceiptBanner && (
              <div className="rounded-2xl bg-[#EDE7F8] border border-[#D4C2EE] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-semibold text-[#221B30]">
                    {isEn ? 'Save your order receipt' : 'Simpan bukti pesananmu'}
                  </p>
                  <p className="text-xs text-[#403652] leading-relaxed">
                    {isEn
                      ? 'Keep this PNG receipt on your device before the 24-hour link expires.'
                      : 'Simpan gambar bukti PNG di perangkatmu sebelum tautan 24 jam ini kedaluwarsa.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveReceipt()}
                  disabled={savingReceipt}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#7C5CBF] text-white text-xs font-semibold hover:bg-[#6A4BAE] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>{isEn ? 'Save Receipt (Image)' : 'Simpan Bukti (Gambar)'}</span>
                </button>
              </div>
            )}

            {/* Paid / Processing / Completed Success Banner + WIB Operational Hours */}
            {isPaidOrFurther && (
              <div className="rounded-2xl bg-[#DCFCE7] border border-[#BBF7D0] p-4">
                <div className="flex items-start gap-2.5 text-[#14532D]">
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-[#166534]" />
                  <div className="space-y-1 text-xs min-w-0">
                    <p className="text-sm font-semibold">
                      {isEn
                        ? 'QRIS payment received successfully!'
                        : 'Pembayaran QRIS berhasil diterima!'}
                    </p>
                    <p className="leading-relaxed">{effectiveOperationalNotice}</p>
                    {order.status === 'Paid' && redirectCountdown !== null && (
                      <p className="font-accent-mono font-semibold text-[#166534] pt-0.5">
                        {isEn
                          ? `Redirecting automatically to admin WhatsApp in ${redirectCountdown} seconds...`
                          : `Mengarahkan otomatis ke WhatsApp admin dalam ${redirectCountdown} detik...`}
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
                    operationalNotice: waOperationalNotice,
                    storeName,
                  })}
                  onClick={() => {
                    clearRedirectTimers();
                    markPaidWaRedirected(order.orderId);
                    redirectTriggeredForRef.current = order.orderId;
                    setRedirectCountdown(null);
                  }}
                  className="w-full min-h-[52px] inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#15803D] text-white text-sm sm:text-base font-bold hover:bg-[#166534] transition-colors text-center shadow-xs"
                >
                  <MessageCircle className="w-5 h-5 shrink-0" />
                  <span>
                    {isEn
                      ? 'Send Payment Proof via WhatsApp (required)'
                      : 'Kirim Bukti Pembayaran ke WhatsApp (wajib)'}
                  </span>
                </a>
                <p className="text-xs text-center font-semibold text-[#166534]">
                  {isEn
                    ? 'Orders are processed once payment proof is sent.'
                    : 'Pesanan diproses setelah bukti dikirim.'}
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
                      className={`inline-flex items-center gap-1 font-accent-mono font-semibold shrink-0 ${
                        isQrExpired ? 'text-[#991B1B]' : 'text-[#92400E]'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      {isQrExpired
                        ? isEn
                          ? 'Expired'
                          : 'Kedaluwarsa'
                        : formatCountdown(remainingMs)}
                    </span>
                  )}
                </div>

                {!isQrExpired ? (
                  qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={isEn ? `QRIS Payment ${order.orderId}` : `QRIS Pembayaran ${order.orderId}`}
                      className="w-56 max-w-full aspect-square rounded-xl bg-white p-2 border border-[#E8DFF5]"
                    />
                  ) : (
                    <img
                      src={order.qrImageUrl || ''}
                      alt={isEn ? `QRIS Payment ${order.orderId}` : `QRIS Pembayaran ${order.orderId}`}
                      referrerPolicy="no-referrer"
                      className="w-56 max-w-full aspect-square rounded-xl bg-white p-2 border border-[#E8DFF5] object-contain"
                    />
                  )
                ) : (
                  <div className="w-full rounded-xl bg-[#FEE2E2] border border-[#FECACA] p-4 text-xs text-[#991B1B] leading-relaxed">
                    {isEn
                      ? 'QRIS payment time has expired. Tap Check Payment Status to verify or create a new order.'
                      : 'Waktu pembayaran QRIS telah habis. Tekan Cek Status Pembayaran untuk memastikan atau buat pesanan baru.'}
                  </div>
                )}

                <div className="space-y-0.5">
                  <p className="text-xs text-[#625874]">
                    {isEn ? 'Exact Payment Amount' : 'Nominal Exact Bayar'}
                  </p>
                  <p className="font-accent-mono text-2xl font-bold text-[#7C5CBF]">
                    {formatIDR(order.price)}
                  </p>
                  <p className="font-accent-mono text-[11px] text-[#6E6482]">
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
                  {checkingPayment
                    ? isEn
                      ? 'Checking...'
                      : 'Memeriksa...'
                    : isEn
                      ? 'Check Payment Status'
                      : 'Cek Status Pembayaran'}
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
                  className="w-full min-h-[52px] inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#15803D] text-white text-sm sm:text-base font-bold hover:bg-[#166534] transition-colors text-center shadow-xs"
                >
                  <MessageCircle className="w-5 h-5 shrink-0" />
                  <span>
                    {isEn
                      ? 'Confirm & Pay via Admin WhatsApp'
                      : 'Konfirmasi & Bayar via WhatsApp Admin'}
                  </span>
                </a>
                <p className="text-xs text-center text-[#625874] leading-relaxed">
                  {isEn
                    ? 'Your order has been saved. Send the WhatsApp message above to admin for payment instructions.'
                    : 'Pesanan sudah tercatat di sistem. Kirim pesan WhatsApp di atas ke admin untuk instruksi pembayaran.'}
                </p>
              </div>
            ) : null}

            {/* Cancelled Notice */}
            {order.status === 'Cancelled' && (
              <div className="rounded-2xl bg-[#FEE2E2] border border-[#FECACA] p-4 text-xs text-[#991B1B] flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">
                  {isEn
                    ? 'This order was cancelled or the QRIS payment expired. Please return home and create a new order to continue.'
                    : 'Pesanan ini dibatalkan atau pembayaran QRIS telah kedaluwarsa. Silakan kembali ke beranda dan buat pesanan baru jika ingin melanjutkan.'}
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
                <span className="text-[#625874] shrink-0">
                  {isEn ? 'Roblox Username' : 'Username Roblox'}
                </span>
                <span className="font-medium text-[#221B30] truncate">@{order.robloxUsername}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#625874] shrink-0">{isEn ? 'Package' : 'Paket'}</span>
                <span className="font-accent-mono font-medium text-[#221B30]">
                  {order.robux.toLocaleString(isEn ? 'en-US' : 'id-ID')} Robux
                </span>
              </div>
              {Boolean(order.discountAmount && order.discountAmount > 0) && (
                <>
                  <div className="flex justify-between gap-3">
                    <span className="text-[#625874] shrink-0">
                      {isEn ? 'Original price' : 'Harga asli'}
                    </span>
                    <span className="font-accent-mono text-[#6E6482] line-through">
                      {formatIDR(order.price + (order.discountAmount || 0))}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-[#625874] shrink-0">
                      {isEn ? 'Discount' : 'Diskon'} (
                      {order.promoCode === 'flash-sale'
                        ? isEn
                          ? 'Flash Sale'
                          : 'Diskon Cepat'
                        : order.promoCode || 'Promo'}
                      )
                    </span>
                    <span className="font-accent-mono font-medium text-[#166534]">
                      -{formatIDR(order.discountAmount || 0)}
                    </span>
                  </div>
                </>
              )}
              <div className="flex justify-between gap-3">
                <span className="text-[#625874] shrink-0">Total</span>
                <span className="font-accent-mono font-semibold text-[#221B30]">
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
                  <p className="text-xs text-[#625874] mb-1">
                    {isEn ? 'Note from Admin' : 'Catatan dari Admin'}
                  </p>
                  <p className="text-sm text-[#221B30] leading-relaxed">{order.adminNote}</p>
                </div>
              )}

              <p className="text-xs text-[#6E6482] pt-1">
                {isEn ? 'Updated: ' : 'Diperbarui: '}
                {formatTimestamp(order.updatedAt, lang)}
              </p>
            </div>

            {/* Status History */}
            <div className="rounded-2xl bg-white border border-[#E8DFF5] p-4 space-y-2 text-xs">
              <p className="font-medium text-[#625874]">
                {isEn ? 'Status History' : 'Riwayat Status'}
              </p>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#221B30]">
                  {isEn ? 'Order Created' : 'Pesanan Dibuat'}
                </span>
                <span className="text-[#6E6482] text-right">
                  {formatTimestamp(order.createdAt, lang)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E8DFF5]">
                <span className="font-semibold text-[#221B30]">
                  {isEn
                    ? `Latest: ${getStatusLabel(order.status, 'en')}`
                    : `Terkini: ${getStatusLabel(order.status, 'id')}`}
                </span>
                <span className="text-[#6E6482] text-right">
                  {formatTimestamp(order.updatedAt, lang)}
                </span>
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
                    <span>
                      {isEn
                        ? 'Chat on WA for faster processing (if admin is online)'
                        : 'Chat WA agar lebih cepat (jika admin aktif)'}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-80" />
                  </a>
                  <p className="text-xs text-center text-[#625874]">
                    {isPaidOrFurther
                      ? isEn
                        ? 'Status updates in real time. Bookmark this page to check anytime.'
                        : 'Status diperbarui real-time. Simpan tautan halaman ini untuk memantau kapan saja.'
                      : isEn
                        ? 'Status updates automatically once payment is verified.'
                        : 'Status berubah otomatis setelah pembayaran terverifikasi.'}
                  </p>
                </div>
              )}

            {/* Compact Order ID switcher at bottom so users can look up another order */}
            <div className="pt-2">
              <p className="text-xs text-[#625874] mb-2">
                {isEn ? 'Check another Order ID' : 'Cek Order ID lain'}
              </p>
              {searchForm}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
