import { useEffect, useRef, useState } from 'react';
import { Bell, ExternalLink, Search, X } from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  db,
  requestNotificationPermission,
  showBrowserNotification,
  supportsBrowserNotifications,
} from '../lib/firebase';
import { NotificationRecord, OrderRecord } from '../types/store';
import {
  buildOrderWhatsAppUrl,
  formatIDR,
  formatTimestamp,
  getStatusLabel,
  getStatusStyle,
} from '../utils/format';

interface OrderTrackerModalProps {
  open: boolean;
  initialOrderId: string;
  adminWhatsapp: string;
  onClose: () => void;
}

export function OrderTrackerModal({
  open,
  initialOrderId,
  adminWhatsapp,
  onClose,
}: OrderTrackerModalProps) {
  const [inputCode, setInputCode] = useState(initialOrderId);
  const [activeOrderId, setActiveOrderId] = useState(initialOrderId);
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [notifPerm, setNotifPerm] = useState<string>(
    supportsBrowserNotifications() ? Notification.permission : 'unsupported'
  );
  const prevStatusRef = useRef<string | null>(null);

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

    const notifQuery = query(
      collection(db, 'notifications'),
      where('audience', '==', 'order'),
      where('orderId', '==', cleanId),
      limit(10)
    );

    const unsubNotif = onSnapshot(
      notifQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as NotificationRecord)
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
        setNotifications(list);
      },
      () => {
        setNotifications([]);
      }
    );

    return () => {
      unsubOrder();
      unsubNotif();
    };
  }, [open, activeOrderId]);

  if (!open) return null;

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveOrderId(inputCode.trim().toUpperCase());
  };

  const handleEnableNotifications = async () => {
    const res = await requestNotificationPermission();
    setNotifPerm(res);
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
              placeholder="Masukkan Order ID (cth: IRM-261213-AB12C)"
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
                    <span className="font-medium text-[#221B30]">{order.robloxUsername}</span>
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

              {notifications.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#625874]">Riwayat Notifikasi</p>
                  <div className="divide-y divide-[#E8DFF5] border border-[#E8DFF5] rounded-xl overflow-hidden">
                    {notifications.map((n) => (
                      <div key={n.id} className="p-3.5 bg-white">
                        <p className="text-xs font-semibold text-[#221B30]">{n.title}</p>
                        <p className="text-xs text-[#625874] mt-0.5">{n.message}</p>
                        <p className="text-[11px] text-[#877D99] mt-1">
                          {formatTimestamp(n.createdAt)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <a
                href={buildOrderWhatsAppUrl({
                  adminPhone: adminWhatsapp,
                  username: order.robloxUsername,
                  robux: order.robux,
                  price: order.price,
                  orderId: order.orderId,
                })}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#F3EFFA] text-[#543991] text-sm font-medium hover:bg-[#E8DFF5] transition-colors"
              >
                Hubungi Admin via WhatsApp
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
