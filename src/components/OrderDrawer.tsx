import { useState, useEffect } from 'react';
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
  User as UserIcon,
} from 'lucide-react';
import { collection, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { Product, PromoRecord } from '../types/store';
import {
  buildOrderWhatsAppMessage,
  buildOrderWhatsAppUrl,
  calculatePromoDiscount,
  formatIDR,
  formatMYR,
  formatWhatsappForUrl,
  generateOrderId,
  maskWhatsapp,
  normalizeWhatsapp,
  validateRobloxUsername,
  validateWhatsappInput,
} from '../utils/format';

interface RobloxProfile {
  exists: boolean;
  id?: number;
  username?: string;
  displayName?: string;
  hasVerifiedBadge?: boolean;
  avatarUrl?: string | null;
  error?: string;
}

interface OrderDrawerProps {
  product: Product | null;
  storeIsOpen: boolean;
  adminWhatsapp: string;
  onClose: () => void;
  onOrderCreated: (orderId: string) => void;
}

interface CreatedOrderResult {
  orderId: string;
  username: string;
  robux: number;
  price: number;
  whatsappUrl: string;
  messagePreview: string;
}

export function OrderDrawer({
  product,
  storeIsOpen,
  adminWhatsapp,
  onClose,
  onOrderCreated,
}: OrderDrawerProps) {
  const [username, setUsername] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdOrder, setCreatedOrder] = useState<CreatedOrderResult | null>(null);
  const [copied, setCopied] = useState(false);

  // Live Roblox profile lookup state
  const [lookupLoading, setLookupLoading] = useState(false);
  const [robloxProfile, setRobloxProfile] = useState<RobloxProfile | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Promo code state
  const [promoInput, setPromoInput] = useState('');
  const [promoLoading, setPromoLoading] = useState(false);
  const [appliedPromo, setAppliedPromo] = useState<PromoRecord | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);

  useEffect(() => {
    setUsername('');
    setWhatsapp('');
    setError(null);
    setCreatedOrder(null);
    setCopied(false);
    setRobloxProfile(null);
    setLookupLoading(false);
    setAvatarFailed(false);
    setPromoInput('');
    setPromoLoading(false);
    setAppliedPromo(null);
    setPromoError(null);
  }, [product?.id, product?.robux]);

  const fetchRobloxProfile = async (rawName: string) => {
    const clean = rawName.trim().replace(/^@/, '');
    if (validateRobloxUsername(clean)) {
      setRobloxProfile(null);
      return;
    }

    setLookupLoading(true);
    setAvatarFailed(false);
    try {
      const res = await fetch(`/api/roblox/lookup?username=${encodeURIComponent(clean)}`);
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Non-JSON response');
      }
      const data = (await res.json()) as RobloxProfile;
      setRobloxProfile(data);
    } catch {
      setRobloxProfile({
        exists: false,
        error: 'Tidak dapat memuat profil Roblox saat ini. Kamu tetap bisa lanjut pesan.',
      });
    } finally {
      setLookupLoading(false);
    }
  };

  // Auto-lookup Roblox profile after user pauses typing
  useEffect(() => {
    if (!product || createdOrder) return;
    const clean = username.trim().replace(/^@/, '');
    if (clean.length < 3 || validateRobloxUsername(clean)) {
      setRobloxProfile(null);
      setLookupLoading(false);
      return;
    }

    const timer = setTimeout(() => {
      fetchRobloxProfile(clean);
    }, 550);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username, product?.id, createdOrder]);

  if (!product) return null;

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
      if (Array.isArray(data.targetRobux) && data.targetRobux.length > 0 && !data.targetRobux.includes(product.robux)) {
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
    'Halo Admin *ArmetStore*,',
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

    const cleanUsername =
      robloxProfile?.exists && robloxProfile.username
        ? robloxProfile.username
        : username.trim().replace(/^@/, '');
    const cleanPhone = normalizeWhatsapp(whatsapp);

    const usernameError = validateRobloxUsername(cleanUsername);
    if (usernameError) {
      setError(usernameError);
      return;
    }

    const phoneError = validateWhatsappInput(cleanPhone);
    if (phoneError) {
      setError(phoneError);
      return;
    }

    setError(null);
    setSubmitting(true);

    const orderId = generateOrderId();
    const masked = maskWhatsapp(cleanPhone);
    const notifRef = doc(collection(db, 'notifications'));
    const orderRef = doc(db, 'orders', orderId);
    const privateRef = doc(db, 'orderPrivate', orderId);

    try {
      const batch = writeBatch(db);

      batch.set(orderRef, {
        orderId,
        productId: product.id,
        productName: product.name,
        robux: Number(product.robux),
        price: Number(finalPrice),
        ...(appliedPromo && discountAmount > 0
          ? { promoCode: appliedPromo.code, discountAmount }
          : {}),
        robloxUsername: cleanUsername,
        maskedWhatsapp: masked,
        status: 'Pending',
        adminNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(privateRef, {
        orderId,
        whatsapp: cleanPhone,
        createdAt: serverTimestamp(),
      });

      batch.set(notifRef, {
        audience: 'admin',
        orderId,
        title: `Pesanan Baru ${orderId}`,
        message: `${cleanUsername} memesan ${product.robux} Robux (${formatIDR(finalPrice)})${
          appliedPromo ? ` · Promo ${appliedPromo.code}` : ''
        }.`,
        type: 'new_order',
        isRead: false,
        createdAt: serverTimestamp(),
      });

      await batch.commit();

      const whatsappUrl = buildOrderWhatsAppUrl({
        adminPhone: adminWhatsapp,
        username: cleanUsername,
        robux: product.robux,
        price: finalPrice,
        orderId,
        promoCode: appliedPromo?.code,
        discountAmount,
      });

      const messagePreview = buildOrderWhatsAppMessage({
        username: cleanUsername,
        robux: product.robux,
        price: finalPrice,
        orderId,
        promoCode: appliedPromo?.code,
        discountAmount,
      });

      setCreatedOrder({
        orderId,
        username: cleanUsername,
        robux: product.robux,
        price: finalPrice,
        whatsappUrl,
        messagePreview,
      });
      onOrderCreated(orderId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('permission-denied') || msg.includes('insufficient permissions')) {
        setError(
          'Harga atau status paket mungkin baru diperbarui admin. Silakan tutup dan pilih ulang paket terbaru.'
        );
      } else {
        setError('Gagal menyimpan pesanan. Periksa koneksi internet kamu lalu coba lagi.');
      }
      try {
        handleFirestoreError(err, OperationType.WRITE, `orders/${orderId}`);
      } catch {
        // Already surfaced user-friendly error message
      }
    } finally {
      setSubmitting(false);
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
              {createdOrder ? 'Pesanan Tersimpan' : 'Form Pemesanan'}
            </p>
            <h2
              id="order-drawer-title"
              className="font-display text-xl font-bold text-[#221B30] mt-0.5"
            >
              {createdOrder ? 'Lanjutkan ke WhatsApp' : product.name}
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
                <p className="font-mono text-lg font-semibold text-[#221B30] tracking-wide">
                  {createdOrder.orderId}
                </p>
                <p className="text-xs text-[#625874]">
                  Status awal:{' '}
                  <span className="font-medium text-[#92400E]">Menunggu Konfirmasi (Pending)</span>
                </p>
              </div>

              <div className="space-y-2 text-sm">
                <div className="flex justify-between py-2 border-b border-[#E8DFF5]">
                  <span className="text-[#625874]">Username Roblox</span>
                  <span className="font-medium text-[#221B30]">{createdOrder.username}</span>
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

              <div className="rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] p-4">
                <p className="text-xs font-medium text-[#625874] mb-2">
                  Ringkasan pesan WhatsApp otomatis
                </p>
                <pre className="text-xs text-[#403652] whitespace-pre-wrap font-sans leading-relaxed max-h-40 overflow-y-auto">
                  {createdOrder.messagePreview}
                </pre>
              </div>

              <div className="space-y-2.5 pt-1">
                <a
                  href={createdOrder.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  Pesan via WhatsApp
                  <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                </a>
                <p className="text-xs text-center text-[#625874]">
                  Pesanan baru diproses setelah pembayaran dikonfirmasi manual oleh admin di WhatsApp.
                </p>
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

              {/* Flexible ordering notice */}
              <p className="text-xs text-[#625874] bg-[#FAF9FC] border border-[#E8DFF5] rounded-xl px-3.5 py-2.5 leading-relaxed">
                Bebas pilih cara order: isi form di bawah agar tercatat dan bisa dipantau, atau
                langsung chat admin di WhatsApp.
              </p>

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
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Contoh: Roblox"
                    maxLength={20}
                    autoComplete="off"
                    className="flex-1 min-w-0 px-4 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm text-[#221B30] placeholder:text-[#877D99] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
                  />
                  <button
                    type="button"
                    onClick={() => fetchRobloxProfile(username)}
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

                {!lookupLoading && robloxProfile?.exists && (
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

                {!lookupLoading && robloxProfile && !robloxProfile.exists && robloxProfile.error && (
                  <p className="mt-2 text-xs text-[#92400E] bg-[#FEF3C7] rounded-xl px-3 py-2">
                    {robloxProfile.error}
                  </p>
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
                  Nomor kamu disimpan aman dan hanya dapat dilihat oleh admin ArmetStore.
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
                      placeholder="Contoh: IRMA10"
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
                  className="w-full py-3 px-5 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  {submitting ? 'Menyimpan pesanan...' : 'Pesan Sekarang'}
                </button>
                <a
                  href={directWaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-[#E8DFF5] bg-white text-[#403652] text-sm font-medium hover:bg-[#F3EFFA] transition-colors"
                >
                  <MessageCircle className="w-4 h-4 text-[#7C5CBF]" />
                  Atau Order Langsung via WhatsApp
                </a>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
