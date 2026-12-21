import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Bell, Clock, ExternalLink, MessageCircle, RefreshCw, Search, X } from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  db,
  requestNotificationPermission,
  showBrowserNotification,
  supportsBrowserNotifications,
} from '../lib/firebase';
import { BRAND_NAME, OrderRecord, OrderStatus } from '../types/store';
import {
  formatIDR,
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

interface OrderTrackerModalProps {
  open: boolean;
  initialOrderId: string;
  adminWhatsapp: string;
  storeName?: string;
  openHour?: number;
  closeHour?: number;
  onClose: () => void;
}

export function OrderTrackerModal({
  open,
  initialOrderId,
  adminWhatsapp,
  storeName = BRAND_NAME,
  openHour = 7,
  closeHour = 22,
  onClose,
}: OrderTrackerModalProps) {
  const [inputCode, setInputCode] = useState(initialOrderId);
  const [activeOrderId, setActiveOrderId] = useState(initialOrderId);
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [notFound, setNotFound] = useState(false);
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

  useEffect(() => {
    if (initialOrderId) {
      setInputCode(initialOrderId);
      setActiveOrderId(initialOrderId);
    }
  }, [initialOrderId]);

  useEffect(() => {
    if (!open || !activeOrderId) return;

    const cleanId = activeOrderId.trim().toUpperCase();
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
        if (prevStatusRef.current && prevStatusRef.current !== data.status) {
          showBrowserNotification(
            `Status Pesanan ${data.orderId}`,
            `Status berubah menjadi: ${getStatusLabel(data.status)}`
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
  }, [open, activeOrderId]);

  useEffect(() => {
    let active = true;
    if (!order || order.status !== 'Pending' || !order.qrString) {
      setQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(order.qrString, { width: 220, margin: 2 })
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

  const latestWaParamsRef = useRef({
    adminWhatsapp,
    storeName,
    openHour,
    closeHour,
    username: order?.robloxUsername ?? '',
    robux: order?.robux ?? 0,
    price: order?.price ?? 0,
  });
  latestWaParamsRef.current = {
    adminWhatsapp,
    storeName,
    openHour,
    closeHour,
    username: order?.robloxUsername ?? '',
    robux: order?.robux ?? 0,
    price: order?.price ?? 0,
  };

  // Auto-redirect once to admin WhatsApp 3 seconds after order first becomes Paid
  useEffect(() => {
    if (!open || !order?.orderId || order.status !== 'Paid') {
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
      const noticeText = getOperationalScheduleNotice(new Date(), {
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
  }, [open, order?.orderId, order?.status]);

  if (!open) return null;

  const formatCountdown = (ms: number) => {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const hasExpiryTimestamp = Boolean(
    order?.paymentExpiryAt && Number.isFinite(new Date(order.paymentExpiryAt).getTime())
  );
  const isQrExpired = Boolean(
    order && order.status === 'Pending' && hasExpiryTimestamp && remainingMs <= 0
  );

  const scheduleNotice = getOperationalScheduleNotice(new Date(), { openHour, closeHour });

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveOrderId(inputCode.trim().toUpperCase());
  };

  const handleEnableNotifications = async () => {
    const res = await requestNotificationPermission();
    setNotifPerm(res);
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
        setCheckMsg('Pembayaran terkonfirmasi!');
      } else if (data.status === 'Cancelled') {
        setCheckMsg('Pembayaran kedaluwarsa atau dibatalkan.');
      } else {
        setCheckMsg('Masih menunggu pembayaran QRIS.');
      }
    } catch {
      setCheckMsg('Tidak dapat memeriksa status saat ini.');
    } finally {
      setCheckingPayment(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#221B30]/40 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tracker-modal-title"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl border border-[#E8DFF5] max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-5 border-b border-[#E8DFF5]">
          <div>
            <p className="text-xs font-medium text-[#7C5CBF]">Pelacakan Real-Time</p>
            <h2
              id="tracker-modal-title"
              className="font-display text-xl font-bold text-[#221B30] mt-0.5"
            >
              Cek Status Pesanan
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pelacakan"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#625874] hover:bg-[#F3EFFA] hover:text-[#221B30] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <form onSubmit={handleSearch} className="flex gap-2">
            <input
              type="text"
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value.toUpperCase())}
              placeholder="Masukkan Order ID (cth: ARM-261213-AB12C)"
              className="flex-1 min-w-0 px-4 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono text-[#221B30] placeholder:text-[#877D99] placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] transition-colors shrink-0 cursor-pointer"
            >
              <Search className="w-4 h-4" />
              Cari
            </button>
          </form>

          {notifPerm === 'default' && (
            <button
              type="button"
              onClick={handleEnableNotifications}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#F3EFFA] text-[#543991] text-xs font-medium hover:bg-[#E8DFF5] transition-colors cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              Aktifkan notifikasi browser untuk perubahan status
            </button>
          )}

          {loading && (
            <div className="py-10 text-center text-sm text-[#625874]">
              Memeriksa status pesanan...
            </div>
          )}

          {!loading && notFound && (
            <div className="py-8 text-center rounded-xl bg-[#FAF9FC] border border-[#E8DFF5] px-4">
              <p className="text-sm font-medium text-[#221B30]">Pesanan tidak ditemukan</p>
              <p className="text-xs text-[#625874] mt-1">
                Pastikan Order ID yang dimasukkan sesuai dengan kode unik saat kamu membuat pesanan.
              </p>
            </div>
          )}

          {!loading && order && (
            <div className="space-y-4">
              <div className="rounded-xl bg-[#FAF9FC] border border-[#E8DFF5] p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs text-[#625874]">Order ID</p>
                    <p className="font-mono text-base font-semibold text-[#221B30]">
                      {order.orderId}
                    </p>
                  </div>
                  <span
                    className={`inline-block text-xs font-medium px-2.5 py-1 rounded-md ${getStatusStyle(
                      order.status
                    )}`}
                  >
                    {getStatusLabel(order.status)}
                  </span>
                </div>

                <div className="pt-2 border-t border-[#E8DFF5] space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-[#625874]">Username Roblox</span>
                    <span className="font-medium text-[#221B30]">@{order.robloxUsername}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#625874]">Paket</span>
                    <span className="font-medium text-[#221B30] tabular-nums">
                      {order.robux.toLocaleString('id-ID')} Robux
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#625874]">Total</span>
                    <span className="font-mono font-semibold text-[#221B30] tabular-nums">
                      {formatIDR(order.price)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#625874]">WhatsApp</span>
                    <span className="font-mono text-xs text-[#403652]">
                      {order.maskedWhatsapp}
                    </span>
                  </div>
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

              {/* Show QR & live countdown if order is Pending QRIS */}
              {order.status === 'Pending' && (order.qrString || order.qrImageUrl) && (
                <div className="rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] p-4 flex flex-col items-center text-center space-y-2.5">
                  <div className="w-full flex items-center justify-between text-xs">
                    <span className="font-medium text-[#221B30]">
                      Selesaikan pembayaran QRIS
                    </span>
                    {hasExpiryTimestamp && (
                      <span
                        className={`inline-flex items-center gap-1 font-mono font-semibold tabular-nums ${
                          isQrExpired ? 'text-[#991B1B]' : 'text-[#92400E]'
                        }`}
                      >
                        <Clock className="w-3.5 h-3.5" />
                        {isQrExpired ? 'Kedaluwarsa' : formatCountdown(remainingMs)}
                      </span>
                    )}
                  </div>

                  {!isQrExpired ? (
                    <>
                      {qrDataUrl ? (
                        <img
                          src={qrDataUrl}
                          alt={`QRIS ${order.orderId}`}
                          className="w-48 h-48 rounded-lg bg-white p-1.5 border border-[#E8DFF5]"
                        />
                      ) : order.qrImageUrl ? (
                        <img
                          src={order.qrImageUrl}
                          alt={`QRIS ${order.orderId}`}
                          referrerPolicy="no-referrer"
                          className="w-48 h-48 rounded-lg bg-white p-1.5 border border-[#E8DFF5] object-contain"
                        />
                      ) : (
                        <div className="w-48 h-48 rounded-lg bg-white border border-[#E8DFF5] flex items-center justify-center text-xs text-[#625874] px-3">
                          Menyiapkan kode QR...
                        </div>
                      )}
                      <p className="font-mono text-base font-bold text-[#7C5CBF] tabular-nums">
                        {formatIDR(order.price)}
                      </p>
                    </>
                  ) : (
                    <div className="w-full rounded-lg bg-[#FEE2E2] border border-[#FECACA] p-3 text-xs text-[#991B1B]">
                      Waktu pembayaran QRIS sudah berakhir. Klik tombol di bawah untuk memastikan
                      status terbaru atau buat pesanan baru.
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleRecheckPayment()}
                    disabled={checkingPayment}
                    className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl border border-[#E8DFF5] bg-white text-xs font-medium text-[#543991] hover:bg-[#F3EFFA] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingPayment ? 'animate-spin' : ''}`} />
                    {checkingPayment ? 'Memeriksa...' : 'Cek Status Pembayaran'}
                  </button>
                  {checkMsg && <p className="text-xs text-[#403652]">{checkMsg}</p>}
                </div>
              )}

              {/* Operational Hours Info after Paid */}
              {order.status === 'Paid' && (
                <div className="flex items-start gap-2.5 rounded-xl bg-[#DCFCE7] border border-[#BBF7D0] px-3.5 py-3 text-xs text-[#14532D]">
                  <Clock className="w-4 h-4 shrink-0 mt-0.5 text-[#166534]" />
                  <div className="space-y-1">
                    <p className="font-semibold">Pembayaran QRIS berhasil diterima!</p>
                    <p className="leading-relaxed">{scheduleNotice.message}</p>
                    {redirectCountdown !== null && (
                      <p className="font-semibold text-[#166534] pt-0.5">
                        Mengarahkan otomatis ke WhatsApp admin dalam {redirectCountdown} detik...
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-medium text-[#625874]">Riwayat Status</p>
                <div className="border border-[#E8DFF5] rounded-xl bg-white p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#221B30]">Pesanan Dibuat</span>
                    <span className="text-[#877D99]">{formatTimestamp(order.createdAt)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E8DFF5]">
                    <span className="font-semibold text-[#221B30]">
                      Status Terkini: {getStatusLabel(order.status)}
                    </span>
                    <span className="text-[#877D99]">{formatTimestamp(order.updatedAt)}</span>
                  </div>
                </div>
              </div>

              {order.status === 'Paid' ? (
                <div className="space-y-2 pt-1">
                  <a
                    href={buildPaymentProofWaUrl({
                      adminPhone: adminWhatsapp,
                      orderId: order.orderId,
                      username: order.robloxUsername,
                      robux: order.robux,
                      price: order.price,
                      operationalNotice: scheduleNotice.message,
                      storeName,
                    })}
                    onClick={() => {
                      clearRedirectTimers();
                      markPaidWaRedirected(order.orderId);
                      redirectTriggeredForRef.current = order.orderId;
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
                </div>
              ) : (
                <a
                  href={buildFastTrackWaUrl({
                    adminPhone: adminWhatsapp,
                    orderId: order.orderId,
                    username: order.robloxUsername,
                    robux: order.robux,
                    price: order.price,
                    storeName,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#F3EFFA] text-[#543991] text-sm font-medium hover:bg-[#E8DFF5] transition-colors"
                >
                  Chat WA agar lebih cepat (jika admin aktif)
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
