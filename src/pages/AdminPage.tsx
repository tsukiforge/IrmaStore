import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  ExternalLink,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Package,
  Pencil,
  Plus,
  Search,
  Settings,
  ShoppingBag,
  Tag,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAILS,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  playOrderAlertSound,
  requestNotificationPermission,
  showBrowserNotification,
  supportsBrowserNotifications,
} from '../lib/firebase';
import { PWAInstallButton } from '../components/PWAInstallButton';
import {
  ALLOWED_ADMIN_ORDER_TRANSITIONS,
  AnnouncementRecord,
  BRAND_NAME,
  DEFAULT_STORE_SETTINGS,
  FLASH_SALE_DOC_ID,
  INITIAL_ROBUX_PRODUCTS,
  NotificationRecord,
  OrderPrivateRecord,
  OrderRecord,
  OrderStatus,
  Product,
  PromoRecord,
  ROBUX_TIERS,
  StoreSettings,
} from '../types/store';
import {
  buildAdminFollowUpUrl,
  calculatePromoDiscount,
  formatIDR,
  formatTimestamp,
  getStatusLabel,
  getStatusStyle,
  validateCustomerWhatsappForDelivery,
} from '../utils/format';
import {
  buildOperatingHoursLabel,
  normalizeOperatingHour,
} from '../utils/operationalHours';
import { computePublicUntilDate } from '../utils/orderExpiry';
import {
  FLASH_SALE_MAX_PERCENT,
  FLASH_SALE_MIN_PERCENT,
  formatFlashSaleEndText,
  getNextFlashSaleBoundaryMs,
  getTodayEndOfDayWib,
  getWibCalendarParts,
  isFlashSaleActive,
  parseWibDateTimeInput,
  toMillis,
} from '../utils/promo';
import { usePageMeta } from '../hooks/usePageMeta';
import { useFlashSaleNotifications } from '../hooks/useFlashSaleNotifications';
import {
  buildFlashSaleNotification,
  FLASH_SALE_ENDING_SOON_TEXT,
  getFlashSaleCycleId,
  markFlashNotifSent,
  PromoNotificationPayload,
} from '../utils/promoNotifications';
import {
  broadcastWebPushFromAdmin,
  fetchWebPushConfig,
  StoredPushSubscription,
} from '../utils/webPushClient';

type AdminTab = 'dashboard' | 'orders' | 'products' | 'promos' | 'notifications' | 'settings';

export function AdminPage() {
  usePageMeta({ title: 'Panel Admin — ArmettStore', noindex: true });
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdminVerified, setIsAdminVerified] = useState(false);
  const [checkingRole, setCheckingRole] = useState(false);

  // Login state
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [adminDocSaved, setAdminDocSaved] = useState(false);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [toast, setToast] = useState<{ message: string; variant: 'success' | 'error' } | null>(null);

  // Firestore data state
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [privatePhones, setPrivatePhones] = useState<Record<string, string>>({});
  const [products, setProducts] = useState<Product[]>([]);
  const [promos, setPromos] = useState<PromoRecord[]>([]);
  const [flashSaleDoc, setFlashSaleDoc] = useState<PromoRecord | null>(null);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [pushSubscriptions, setPushSubscriptions] = useState<StoredPushSubscription[]>([]);
  const [pushServerConfigured, setPushServerConfigured] = useState<boolean | null>(null);
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);

  // Order filters & editing modal
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<'ALL' | 'REVIEW' | OrderStatus>('ALL');
  const [editingOrder, setEditingOrder] = useState<OrderRecord | null>(null);
  const [editStatus, setEditStatus] = useState<OrderStatus>('Pending');
  const [editAdminNote, setEditAdminNote] = useState('');
  const [resolveReview, setResolveReview] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [orderEditError, setOrderEditError] = useState<string | null>(null);
  const [completedWaTarget, setCompletedWaTarget] = useState<{
    orderId: string;
    username: string;
    waUrl: string;
    phone: string;
  } | null>(null);
  const [latestOrderAlert, setLatestOrderAlert] = useState<OrderRecord | null>(null);

  // Product form
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [prodName, setProdName] = useState('');
  const [prodRobux, setProdRobux] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodSort, setProdSort] = useState('1');
  const [prodActive, setProdActive] = useState(true);
  const [savingProduct, setSavingProduct] = useState(false);
  const [productTierFilter, setProductTierFilter] = useState<'ALL' | 'cheap' | 'mid' | 'expensive'>('ALL');

  // Flash sale (Diskon Cepat) state
  const [flashPercent, setFlashPercent] = useState('15');
  const [flashScope, setFlashScope] = useState<'all' | 'specific'>('all');
  const [flashTargetRobux, setFlashTargetRobux] = useState<number[]>([100, 500]);
  const [flashEndMode, setFlashEndMode] = useState<'today' | 'custom'>('today');
  const [flashEndDate, setFlashEndDate] = useState(() => getWibCalendarParts(new Date()).dateStr);
  const [flashEndTime, setFlashEndTime] = useState('23:59');
  const [savingFlashSale, setSavingFlashSale] = useState(false);
  const [sendingFlashAlert, setSendingFlashAlert] = useState(false);
  const [autoNotifyPromo, setAutoNotifyPromo] = useState(true);
  const [flashNowMs, setFlashNowMs] = useState(() => Date.now());
  const flashFormHydratedRef = useRef(false);

  // Announcement form
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [savingAnn, setSavingAnn] = useState(false);

  // Settings form
  const [settingsForm, setSettingsForm] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [priceRateInput, setPriceRateInput] = useState(
    String(DEFAULT_STORE_SETTINGS.pricePerRobux || 150)
  );
  const [savingSettings, setSavingSettings] = useState(false);

  // Browser notification state
  const [notifPerm, setNotifPerm] = useState<string>(
    supportsBrowserNotifications() ? Notification.permission : 'unsupported'
  );
  const initialOrdersLoadedRef = useRef(false);
  const knownOrderIdsRef = useRef<Set<string>>(new Set());
  const knownOrderStatusRef = useRef<Map<string, OrderStatus>>(new Map());
  const knownReviewIdsRef = useRef<Set<string>>(new Set());

  const notifyToast = (message: string, variant: 'success' | 'error' = 'success') => {
    setToast({ message, variant });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, variant === 'error' ? 5000 : 3200);
  };

  const reportAdminError = (
    err: unknown,
    operation: OperationType,
    path: string,
    fallbackMessage: string
  ): string => {
    try {
      handleFirestoreError(err, operation, path);
    } catch {
      // Prevent rethrowing inside event handlers so admin always sees feedback
    }
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const userMsg =
      rawMsg.includes('permission-denied') || rawMsg.includes('insufficient permissions')
        ? `${fallbackMessage} (Izin ditolak / data tidak valid menurut aturan keamanan.)`
        : fallbackMessage;
    notifyToast(userMsg, 'error');
    return userMsg;
  };

  const syncAdminProfile = async (currentUser: User) => {
    setCheckingRole(true);
    setAuthError(null);
    try {
      const adminDocRef = doc(db, 'admins', currentUser.uid);
      const adminSnap = await getDoc(adminDocRef);
      const resolvedEmail =
        currentUser.email || currentUser.providerData?.find((p) => p.email)?.email || '';
      const resolvedName = (currentUser.displayName || 'Pengguna Google').slice(0, 80);

      if (adminSnap.exists()) {
        setAdminDocSaved(true);
        const role = String(adminSnap.data()?.role || '').toLowerCase();
        setIsAdminVerified(role === 'admin');
      } else if (
        currentUser.emailVerified &&
        currentUser.email &&
        BOOTSTRAPPED_ADMIN_EMAILS.includes(currentUser.email.toLowerCase())
      ) {
        await setDoc(adminDocRef, {
          email: currentUser.email,
          name: (currentUser.displayName || `Admin ${BRAND_NAME}`).slice(0, 80),
          role: 'admin',
          createdAt: serverTimestamp(),
        });
        setAdminDocSaved(true);
        setIsAdminVerified(true);
      } else {
        await setDoc(adminDocRef, {
          email: resolvedEmail || '(email disembunyikan)',
          name: resolvedName,
          role: 'pending',
          createdAt: serverTimestamp(),
        });
        setAdminDocSaved(true);
        setIsAdminVerified(false);
      }
    } catch (err) {
      setAdminDocSaved(false);
      setIsAdminVerified(false);
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: string }).code)
          : '';
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Gagal menyimpan profil ke admins:', code, msg);
      setAuthError(
        `Gagal menyimpan akun ke Firestore (${code || 'error'}). Pastikan rules sudah ter-deploy dan koneksi aktif.`
      );
    } finally {
      setCheckingRole(false);
    }
  };

  // Auth listener & server-verified admin role check
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);

      if (!currentUser) {
        setIsAdminVerified(false);
        setAdminDocSaved(false);
        setCheckingRole(false);
        return;
      }

      await syncAdminProfile(currentUser);
    });

    return unsub;
  }, []);

  // Real-time listeners only after verified admin auth
  useEffect(() => {
    if (!authReady || !user || !isAdminVerified) return;

    const ordersQuery = query(
      collection(db, 'orders'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const unsubOrders = onSnapshot(
      ordersQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as OrderRecord);
        if (!initialOrdersLoadedRef.current) {
          knownOrderIdsRef.current = new Set(list.map((o) => o.id));
          knownOrderStatusRef.current = new Map(list.map((o) => [o.id, o.status]));
          knownReviewIdsRef.current = new Set(list.filter((o) => o.needsReview).map((o) => o.id));
          initialOrdersLoadedRef.current = true;
        } else {
          const newlyFlaggedReview = list.filter(
            (o) => o.needsReview && !knownReviewIdsRef.current.has(o.id)
          );
          const newlyPaid = list.filter(
            (o) => o.status === 'Paid' && knownOrderStatusRef.current.get(o.id) !== 'Paid'
          );
          const newOrders = list.filter((o) => !knownOrderIdsRef.current.has(o.id));
          list.forEach((o) => {
            knownOrderIdsRef.current.add(o.id);
            knownOrderStatusRef.current.set(o.id, o.status);
            if (o.needsReview) knownReviewIdsRef.current.add(o.id);
            else knownReviewIdsRef.current.delete(o.id);
          });
          if (newlyFlaggedReview.length > 0) {
            const revOrder = newlyFlaggedReview[0];
            setLatestOrderAlert(revOrder);
            void showBrowserNotification(
              `PERLU REVIEW MANUAL — ${revOrder.orderId}`,
              `Pembayaran masuk setelah order Cancelled (@${revOrder.robloxUsername}, ${formatIDR(revOrder.price)}).`,
              {
                url: '/admin',
                tag: `admin-review-${revOrder.orderId}`,
                playSound: true,
                requireInteraction: true,
              }
            );
            notifyToast(`Perlu review manual: ${revOrder.orderId} (settlement setelah Cancelled)`, 'error');
          } else if (newlyPaid.length > 0) {
            const paidOrder = newlyPaid[0];
            setLatestOrderAlert(paidOrder);
            void showBrowserNotification(
              `Pembayaran Diterima (PAID) — ${BRAND_NAME}!`,
              `@${paidOrder.robloxUsername} sudah melunasi ${paidOrder.robux} Robux (${formatIDR(paidOrder.price)}) · ${paidOrder.orderId}`,
              {
                url: '/admin',
                tag: `admin-paid-${paidOrder.orderId}`,
                playSound: true,
                requireInteraction: true,
              }
            );
            notifyToast(`Pembayaran QRIS diterima: ${paidOrder.orderId} (siap dikirim!)`);
          } else if (newOrders.length > 0) {
            const first = newOrders[0];
            setLatestOrderAlert(first);
            void showBrowserNotification(
              `Pesanan Baru ${BRAND_NAME}!`,
              `${first.robloxUsername} memesan ${first.robux} Robux (${formatIDR(first.price)}) · ${first.orderId}`,
              {
                url: '/admin',
                tag: `admin-order-${first.orderId}`,
                playSound: true,
                requireInteraction: true,
              }
            );
            notifyToast(`Pesanan baru masuk: ${first.orderId}`);
          }
        }
        setOrders(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'orders');
        } catch {
          // Handled via error UI
        }
      }
    );

    const privateQuery = query(
      collection(db, 'orderPrivate'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const unsubPrivate = onSnapshot(
      privateQuery,
      (snap) => {
        const map: Record<string, string> = {};
        snap.docs.forEach((d) => {
          const data = d.data() as OrderPrivateRecord;
          map[d.id] = data.whatsapp;
        });
        setPrivatePhones(map);
      },
      () => {
        // Admin private phone lookup failure leaves masked phone intact
      }
    );

    const productsQuery = query(
      collection(db, 'products'),
      orderBy('sortOrder', 'asc'),
      limit(50)
    );
    const unsubProducts = onSnapshot(
      productsQuery,
      (snap) => {
        setProducts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Product));
      },
      () => {}
    );

    const unsubFlashSale = onSnapshot(
      doc(db, 'promos', FLASH_SALE_DOC_ID),
      (snap) => {
        if (!snap.exists()) {
          setFlashSaleDoc(null);
          setFlashNowMs(Date.now());
          return;
        }
        const existingFlash = {
          id: snap.id,
          ...snap.data({ serverTimestamps: 'estimate' }),
        } as PromoRecord;
        setFlashSaleDoc(existingFlash);
        setFlashNowMs(Date.now());
        if (!flashFormHydratedRef.current) {
          flashFormHydratedRef.current = true;
          if (typeof existingFlash.discountValue === 'number') {
            setFlashPercent(String(existingFlash.discountValue));
          }
          const hasTargets =
            Array.isArray(existingFlash.targetRobux) && existingFlash.targetRobux.length > 0;
          setFlashScope(hasTargets ? 'specific' : 'all');
          if (hasTargets) {
            setFlashTargetRobux(existingFlash.targetRobux!);
          }
          const endMs = toMillis(existingFlash.endsAt);
          if (endMs !== null) {
            const parts = getWibCalendarParts(new Date(endMs));
            const todayParts = getWibCalendarParts(new Date());
            const isTodayEnd =
              parts.dateStr === todayParts.dateStr && parts.hour === 23 && parts.minute === 59;
            setFlashEndMode(isTodayEnd ? 'today' : 'custom');
            setFlashEndDate(parts.dateStr);
            setFlashEndTime(parts.timeStr);
          }
        }
      },
      (err) => {
        reportAdminError(
          err,
          OperationType.GET,
          `promos/${FLASH_SALE_DOC_ID}`,
          'Gagal memuat status Diskon Cepat.'
        );
      }
    );

    const promosQuery = query(collection(db, 'promos'), limit(50));
    const unsubPromos = onSnapshot(
      promosQuery,
      (snap) => {
        const list = snap.docs.map(
          (d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }) as PromoRecord
        );
        setPromos(list);
      },
      (err) => {
        reportAdminError(
          err,
          OperationType.LIST,
          'promos',
          'Gagal memuat daftar kode promo.'
        );
      }
    );

    const notifQuery = query(
      collection(db, 'notifications'),
      where('audience', '==', 'admin'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const unsubNotifs = onSnapshot(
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
      () => {}
    );

    const annQuery = query(
      collection(db, 'announcements'),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    const unsubAnn = onSnapshot(
      annQuery,
      (snap) => {
        setAnnouncements(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AnnouncementRecord));
      },
      () => {}
    );

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'store'),
      (snap) => {
        if (snap.exists()) {
          const loaded = { ...DEFAULT_STORE_SETTINGS, ...(snap.data() as Partial<StoreSettings>) };
          setSettings(loaded);
          setSettingsForm(loaded);
          setPriceRateInput(String(loaded.pricePerRobux || 150));
        }
      },
      () => {}
    );

    const unsubPushSubs = onSnapshot(
      query(collection(db, 'pushSubscriptions'), limit(500)),
      (snap) => {
        setPushSubscriptions(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StoredPushSubscription, 'id'>) }))
        );
      },
      () => {
        setPushSubscriptions([]);
      }
    );

    void fetchWebPushConfig().then((cfg) => setPushServerConfigured(cfg.configured));

    return () => {
      unsubOrders();
      unsubPrivate();
      unsubProducts();
      unsubFlashSale();
      unsubPromos();
      unsubNotifs();
      unsubAnn();
      unsubSettings();
      unsubPushSubs();
    };
  }, [authReady, user, isAdminVerified]);

  const stats = useMemo(() => {
    return {
      total: orders.length,
      pending: orders.filter((o) => o.status === 'Pending').length,
      paid: orders.filter((o) => o.status === 'Paid').length,
      processing: orders.filter((o) => o.status === 'Processing').length,
      completed: orders.filter((o) => o.status === 'Completed').length,
      cancelled: orders.filter((o) => o.status === 'Cancelled').length,
      needsReview: orders.filter((o) => o.needsReview === true).length,
    };
  }, [orders]);

  useEffect(() => {
    if (!isAdminVerified) return;
    const prevTitle = document.title;
    const displayBrand = settings.storeName || BRAND_NAME;
    const attentionCount = stats.needsReview + stats.paid + stats.pending;
    document.title =
      attentionCount > 0
        ? `(${attentionCount}) Pesanan Aktif — ${displayBrand} Admin`
        : `${displayBrand} Admin`;
    return () => {
      document.title = prevTitle;
    };
  }, [isAdminVerified, stats.needsReview, stats.paid, stats.pending, settings.storeName]);

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      const matchStatus =
        orderStatusFilter === 'ALL'
          ? true
          : orderStatusFilter === 'REVIEW'
            ? o.needsReview === true
            : o.status === orderStatusFilter;
      const matchSearch =
        !q ||
        o.orderId.toLowerCase().includes(q) ||
        o.robloxUsername.toLowerCase().includes(q);
      return matchStatus && matchSearch;
    });
  }, [orders, orderSearch, orderStatusFilter]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      if (productTierFilter === 'cheap') return p.robux <= 100;
      if (productTierFilter === 'mid') return p.robux >= 150 && p.robux <= 500;
      if (productTierFilter === 'expensive') return p.robux >= 550;
      return true;
    });
  }, [products, productTierFilter]);

  // Complete Robux package options for automatic promo builder (synced with Firestore prices + rate)
  const promoCatalogOptions = useMemo(() => {
    const rate = settings.pricePerRobux || 150;
    const map = new Map<number, { robux: number; price: number; name: string }>();
    ROBUX_TIERS.forEach((r) => {
      map.set(r, { robux: r, price: r * rate, name: `${r} Robux` });
    });
    products.forEach((p) => {
      if (p.isActive) {
        map.set(p.robux, { robux: p.robux, price: p.price, name: p.name });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.robux - b.robux);
  }, [products, settings.pricePerRobux]);

  const regularPromos = useMemo(
    () => promos.filter((p) => p.id !== FLASH_SALE_DOC_ID),
    [promos]
  );

  useEffect(() => {
    const boundaryMs = getNextFlashSaleBoundaryMs(flashSaleDoc, flashNowMs);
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
  }, [flashSaleDoc?.isActive, flashSaleDoc?.autoApply, flashSaleDoc?.startsAt, flashSaleDoc?.endsAt, flashNowMs]);

  const flashSaleActiveNow = isFlashSaleActive(flashSaleDoc, flashNowMs);
  const flashSaleStartMs = toMillis(flashSaleDoc?.startsAt);
  const flashSaleEndMs = toMillis(flashSaleDoc?.endsAt);
  const flashSalePendingStart =
    Boolean(flashSaleDoc?.isActive) &&
    flashSaleDoc?.autoApply === true &&
    flashSaleStartMs !== null &&
    flashSaleEndMs !== null &&
    flashNowMs < flashSaleStartMs &&
    flashNowMs <= flashSaleEndMs;
  const flashSaleExpired =
    Boolean(flashSaleDoc?.isActive) && flashSaleEndMs !== null && flashNowMs > flashSaleEndMs;

  const flashPreviewItems = useMemo(() => {
    const rate = settings.pricePerRobux || 150;
    const parsedPct = Math.floor(Number(flashPercent) || 0);
    const pct = Math.max(0, Math.min(FLASH_SALE_MAX_PERCENT, parsedPct));
    const previewRobux =
      flashScope === 'specific'
        ? flashTargetRobux.slice().sort((a, b) => a - b).slice(0, 6)
        : [100, 500];

    return previewRobux.map((r) => {
      const found = promoCatalogOptions.find((o) => o.robux === r);
      const originalPrice = found ? found.price : r * rate;
      const discount =
        pct >= FLASH_SALE_MIN_PERCENT
          ? calculatePromoDiscount(originalPrice, {
              discountType: 'percent',
              discountValue: pct,
              minOrder: 0,
              maxDiscount: 0,
            })
          : 0;
      return {
        robux: r,
        originalPrice,
        discount,
        finalPrice: Math.max(0, originalPrice - discount),
      };
    });
  }, [flashPercent, flashScope, flashTargetRobux, promoCatalogOptions, settings.pricePerRobux]);

  const handleGoogleLogin = async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: string }).code)
          : '';
      const msg = err instanceof Error ? err.message : '';
      if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
        setAuthError('Jendela login ditutup sebelum selesai.');
      } else if (code === 'auth/unauthorized-domain') {
        setAuthError(
          'Domain ini belum terdaftar di Firebase Console → Authentication → Settings → Authorized domains.'
        );
      } else if (code === 'auth/invalid-api-key') {
        setAuthError('Konfigurasi VITE_FIREBASE_API_KEY belum terpasang atau tidak valid.');
      } else {
        setAuthError('Gagal masuk dengan Google. Pastikan akun sudah diizinkan.');
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setIsAdminVerified(false);
    initialOrdersLoadedRef.current = false;
    knownOrderIdsRef.current = new Set();
  };

  const openWhatsAppTab = (url: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const openEditOrder = (order: OrderRecord) => {
    setEditingOrder(order);
    setEditStatus(order.status);
    setEditAdminNote(order.adminNote || '');
    setResolveReview(false);
    setOrderEditError(null);
  };

  const handleSaveOrderUpdate = async (e: React.FormEvent, skipWaCheck = false) => {
    e.preventDefault();
    if (!editingOrder) return;
    setOrderEditError(null);

    const allowedNext = ALLOWED_ADMIN_ORDER_TRANSITIONS[editingOrder.status] || [editingOrder.status];
    if (!allowedNext.includes(editStatus)) {
      setOrderEditError(
        `Transisi status tidak diizinkan: ${editingOrder.status} → ${editStatus}. Alur wajib: Pending → Paid (otomatis QRIS) → Processing → Completed.`
      );
      return;
    }

    setSavingOrder(true);
    try {
      let autoWaUrl: string | null = null;
      let resolvedWaDigits = '';

      if (editStatus === 'Completed' && !skipWaCheck) {
        let rawPhone = privatePhones[editingOrder.id] || '';
        if (!rawPhone) {
          try {
            const privateSnap = await getDoc(doc(db, 'orderPrivate', editingOrder.id));
            if (privateSnap.exists()) {
              rawPhone = String((privateSnap.data() as OrderPrivateRecord).whatsapp || '');
            }
          } catch {
            // Fall through to validation error if private phone lookup fails
          }
        }

        const waCheck = validateCustomerWhatsappForDelivery(rawPhone);
        if (!waCheck.valid) {
          const errMsg = `${waCheck.error} Status belum diubah ke Completed karena pesan WhatsApp pembeli tidak dapat dikirim.`;
          setOrderEditError(errMsg);
          notifyToast(waCheck.error || 'Nomor WhatsApp pembeli tidak terdaftar.');
          setSavingOrder(false);
          return;
        }

        resolvedWaDigits = waCheck.waDigits;
        autoWaUrl = buildAdminFollowUpUrl({
          customerPhone: waCheck.waDigits,
          orderId: editingOrder.orderId,
          username: editingOrder.robloxUsername,
          robux: editingOrder.robux,
          price: editingOrder.price,
          status: 'Completed',
          adminNote: editAdminNote.trim(),
        });
      }

      const updatePayload: Record<string, unknown> = {
        status: editStatus,
        adminNote: editAdminNote.trim().slice(0, 300),
        publicUntil: Timestamp.fromDate(computePublicUntilDate()),
        updatedAt: serverTimestamp(),
      };
      if (editingOrder.needsReview && resolveReview) {
        updatePayload.needsReview = false;
        updatePayload.reviewReason = '';
      }

      await updateDoc(doc(db, 'orders', editingOrder.id), updatePayload);

      const updatedOrder = editingOrder;
      setEditingOrder(null);
      setOrderEditError(null);

      if (autoWaUrl) {
        setCompletedWaTarget({
          orderId: updatedOrder.orderId,
          username: updatedOrder.robloxUsername,
          waUrl: autoWaUrl,
          phone: resolvedWaDigits,
        });
        openWhatsAppTab(autoWaUrl);
        notifyToast(`Pesanan ${updatedOrder.orderId} selesai! Mengarahkan ke WhatsApp pembeli.`);
      } else {
        notifyToast(`Pesanan ${updatedOrder.orderId} berhasil diperbarui.`);
      }
    } catch (err) {
      const userMsg = reportAdminError(
        err,
        OperationType.UPDATE,
        `orders/${editingOrder.id}`,
        'Gagal memperbarui status pesanan. Periksa alur status dan koneksi internet.'
      );
      setOrderEditError(userMsg);
    } finally {
      setSavingOrder(false);
    }
  };

  const handleSeedProductsByTier = async (tier: 'ALL' | 'cheap' | 'mid' | 'expensive') => {
    const rate = settings.pricePerRobux || 150;
    const targets = INITIAL_ROBUX_PRODUCTS.filter((p) => {
      if (tier === 'cheap') return p.robux <= 100;
      if (tier === 'mid') return p.robux >= 150 && p.robux <= 500;
      if (tier === 'expensive') return p.robux >= 550;
      return true;
    });
    if (targets.length === 0) return;

    setSavingProduct(true);
    try {
      const existingIds = new Set(products.map((p) => p.id));
      const batch = writeBatch(db);
      targets.forEach((p) => {
        const docId = `robux-${p.robux}`;
        const ref = doc(db, 'products', docId);
        const computedPrice = p.robux * rate;
        if (existingIds.has(docId)) {
          // Update existing doc without touching immutable createdAt
          batch.update(ref, {
            name: p.name,
            robux: p.robux,
            price: computedPrice,
            description: p.description,
            isActive: p.isActive,
            sortOrder: p.sortOrder,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(ref, {
            ...p,
            price: computedPrice,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      });
      await batch.commit();
      const label =
        tier === 'cheap'
          ? 'Murah (10–100R)'
          : tier === 'mid'
            ? 'Sedang (150–500R)'
            : tier === 'expensive'
              ? 'Mahal (550–2000R)'
              : 'Lengkap (10R–2000R)';
      notifyToast(`${targets.length} paket ${label} berhasil disimpan ke Firestore.`);
    } catch (err) {
      reportAdminError(err, OperationType.WRITE, 'products', 'Gagal mengisi pricelist paket Robux.');
    } finally {
      setSavingProduct(false);
    }
  };

  const openNewProductModal = () => {
    setEditingProduct(null);
    setProdName('');
    setProdRobux('');
    setProdPrice('');
    setProdDesc('');
    setProdSort(String(products.length + 1));
    setProdActive(true);
    setProductModalOpen(true);
  };

  const openEditProductModal = (p: Product) => {
    setEditingProduct(p);
    setProdName(p.name);
    setProdRobux(String(p.robux));
    setProdPrice(String(p.price));
    setProdDesc(p.description || '');
    setProdSort(String(p.sortOrder));
    setProdActive(p.isActive);
    setProductModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const robuxNum = Number(prodRobux);
    const priceNum = Number(prodPrice);
    const sortNum = Number(prodSort) || 1;
    if (!prodName.trim() || robuxNum < 1 || priceNum < 1000) return;

    setSavingProduct(true);
    try {
      if (editingProduct) {
        await updateDoc(doc(db, 'products', editingProduct.id), {
          name: prodName.trim().slice(0, 80),
          robux: robuxNum,
          price: priceNum,
          description: prodDesc.trim().slice(0, 200),
          sortOrder: sortNum,
          isActive: prodActive,
          updatedAt: serverTimestamp(),
        });
        notifyToast('Paket Robux berhasil diperbarui.');
      } else {
        await addDoc(collection(db, 'products'), {
          name: prodName.trim().slice(0, 80),
          robux: robuxNum,
          price: priceNum,
          description: prodDesc.trim().slice(0, 200),
          sortOrder: sortNum,
          isActive: prodActive,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        notifyToast('Paket Robux baru berhasil ditambahkan.');
      }
      setProductModalOpen(false);
    } catch (err) {
      reportAdminError(err, OperationType.WRITE, 'products', 'Gagal menyimpan paket Robux.');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleToggleProduct = async (p: Product) => {
    try {
      await updateDoc(doc(db, 'products', p.id), {
        isActive: !p.isActive,
        updatedAt: serverTimestamp(),
      });
      notifyToast(p.isActive ? `${p.name} dinonaktifkan.` : `${p.name} diaktifkan.`);
    } catch (err) {
      reportAdminError(err, OperationType.UPDATE, `products/${p.id}`, `Gagal mengubah status ${p.name}.`);
    }
  };

  const handleDeleteProduct = async (p: Product) => {
    try {
      await deleteDoc(doc(db, 'products', p.id));
      notifyToast(`${p.name} dihapus.`);
    } catch (err) {
      reportAdminError(err, OperationType.DELETE, `products/${p.id}`, `Gagal menghapus ${p.name}.`);
    }
  };

  const handleTogglePromo = async (p: PromoRecord) => {
    try {
      await updateDoc(doc(db, 'promos', p.id), {
        isActive: !p.isActive,
        updatedAt: serverTimestamp(),
      });
      notifyToast(p.isActive ? `Promo ${p.code} dinonaktifkan.` : `Promo ${p.code} diaktifkan.`);
    } catch (err) {
      reportAdminError(err, OperationType.UPDATE, `promos/${p.id}`, `Gagal mengubah status promo ${p.code}.`);
    }
  };

  const handleToggleFlashTargetRobux = (robux: number) => {
    setFlashTargetRobux((prev) =>
      prev.includes(robux) ? prev.filter((item) => item !== robux) : [...prev, robux]
    );
  };

  const handleActivateFlashSale = async (e: React.FormEvent) => {
    e.preventDefault();
    const pct = Math.floor(Number(flashPercent) || 0);
    if (pct < FLASH_SALE_MIN_PERCENT || pct > FLASH_SALE_MAX_PERCENT) {
      notifyToast(`Persen diskon cepat harus antara ${FLASH_SALE_MIN_PERCENT}% sampai ${FLASH_SALE_MAX_PERCENT}%.`);
      return;
    }

    const targets =
      flashScope === 'specific'
        ? Array.from(new Set(flashTargetRobux)).sort((a, b) => a - b).slice(0, 50)
        : [];
    if (flashScope === 'specific' && targets.length === 0) {
      notifyToast('Pilih minimal 1 paket Robux untuk Diskon Cepat.');
      return;
    }

    const now = new Date();
    const endsAtDate =
      flashEndMode === 'today'
        ? getTodayEndOfDayWib(now)
        : parseWibDateTimeInput(flashEndDate, flashEndTime);

    if (!endsAtDate) {
      notifyToast('Tanggal atau jam berakhir WIB tidak valid.');
      return;
    }
    if (endsAtDate.getTime() <= now.getTime() + 60_000) {
      notifyToast('Waktu berakhir Diskon Cepat harus minimal 1 menit dari sekarang.');
      return;
    }

    setSavingFlashSale(true);
    try {
      const ref = doc(db, 'promos', FLASH_SALE_DOC_ID);
      const existingSnap = await getDoc(ref);
      const existingData = existingSnap.exists() ? existingSnap.data() : null;
      // Backdate startsAt by 2 minutes so slight client/server clock skew never leaves
      // a newly activated flash sale stuck as "Nonaktif" on Admin, Storefront, or OrderPage.
      const startsAtTs = Timestamp.fromMillis(now.getTime() - 2 * 60_000);
      const endsAtTs = Timestamp.fromDate(endsAtDate);
      const payload = {
        code: FLASH_SALE_DOC_ID,
        autoApply: true as const,
        discountType: 'percent' as const,
        discountValue: pct,
        minOrder: 0,
        maxDiscount: 0,
        targetRobux: targets,
        startsAt: startsAtTs,
        endsAt: endsAtTs,
        isActive: true,
        updatedAt: serverTimestamp(),
      };

      if (existingSnap.exists() && existingData?.createdAt) {
        await updateDoc(ref, payload);
      } else {
        await setDoc(ref, {
          ...payload,
          createdAt: existingData?.createdAt ?? serverTimestamp(),
        });
      }

      setFlashNowMs(Date.now());
      const cycleId = `${endsAtDate.getTime()}-${pct}-${targets.join(',') || 'all'}`;
      if (autoNotifyPromo) {
        const promoPayload = buildFlashSaleNotification(
          'activated',
          { discountValue: pct, targetRobux: targets, endsAt: endsAtDate },
          now
        );
        const pushSummary = await publishPromoNotification(promoPayload);
        notifyToast(
          pushSummary
            ? `Diskon Cepat ${pct}% aktif + notifikasi terkirim (${pushSummary}).`
            : `Diskon Cepat ${pct}% aktif + pengumuman website dibuat.`
        );
      } else {
        notifyToast(`Diskon Cepat ${pct}% berhasil diaktifkan.`);
      }
      // Reset ending_soon/ended dedup only for this newly activated cycle implicitly via unique cycleId
      void cycleId;
    } catch (err) {
      reportAdminError(
        err,
        OperationType.WRITE,
        `promos/${FLASH_SALE_DOC_ID}`,
        'Gagal mengaktifkan Diskon Cepat.'
      );
    } finally {
      setSavingFlashSale(false);
    }
  };

  const publishPromoNotification = async (
    payload: PromoNotificationPayload
  ): Promise<string | null> => {
    try {
      await addDoc(collection(db, 'announcements'), {
        title: payload.title.slice(0, 100),
        message: payload.message.slice(0, 400),
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      reportAdminError(
        err,
        OperationType.CREATE,
        'announcements',
        'Gagal membuat pengumuman promo di website.'
      );
      return null;
    }

    if (!user || pushSubscriptions.length === 0) {
      return pushSubscriptions.length === 0 ? 'web aktif, 0 perangkat PWA' : null;
    }

    try {
      const idToken = await user.getIdToken();
      const result = await broadcastWebPushFromAdmin({
        idToken,
        subscriptions: pushSubscriptions.map((s) => ({
          endpoint: s.endpoint,
          p256dh: s.p256dh,
          auth: s.auth,
        })),
        title: payload.title,
        body: payload.message,
        url: payload.url,
        tag: payload.tag,
      });

      if (result.expiredEndpoints.length > 0) {
        const expiredSet = new Set(result.expiredEndpoints);
        const toDelete = pushSubscriptions.filter((s) => expiredSet.has(s.endpoint));
        await Promise.allSettled(
          toDelete.map((s) => deleteDoc(doc(db, 'pushSubscriptions', s.id)))
        );
      }

      if (!result.configured) {
        return 'web aktif, Web Push perlu VAPID di server';
      }
      return `${result.sent} PWA ter-notif`;
    } catch {
      return 'web aktif, push PWA gagal dikirim';
    }
  };

  useFlashSaleNotifications({
    flashSale: flashSaleDoc,
    scope: 'admin',
    enabled: Boolean(isAdminVerified && autoNotifyPromo),
    showLocalNotification: false,
    onEvent: (payload) => {
      void publishPromoNotification(payload).then((summary) => {
        notifyToast(
          summary
            ? `Notifikasi promo otomatis terkirim (${summary}).`
            : `Notifikasi promo "${payload.title}" dibuat di website.`
        );
      });
    },
  });

  const handleSendFlashEndingSoonNow = async () => {
    if (!flashSaleDoc) return;
    setSendingFlashAlert(true);
    try {
      const payload = buildFlashSaleNotification('ending_soon', flashSaleDoc, new Date());
      const cycleId = getFlashSaleCycleId(flashSaleDoc);
      if (cycleId) {
        markFlashNotifSent('admin', cycleId, 'ending_soon');
      }
      const summary = await publishPromoNotification(payload);
      notifyToast(
        summary
          ? `Pengingat "hampir habis" terkirim (${summary}).`
          : 'Pengingat "hampir habis" diterbitkan ke website.'
      );
    } finally {
      setSendingFlashAlert(false);
    }
  };

  const handleDisableFlashSale = async () => {
    if (!flashSaleDoc) return;
    setSavingFlashSale(true);
    try {
      await updateDoc(doc(db, 'promos', FLASH_SALE_DOC_ID), {
        isActive: false,
        updatedAt: serverTimestamp(),
      });
      setFlashNowMs(Date.now());
      if (autoNotifyPromo) {
        const cycleId = getFlashSaleCycleId(flashSaleDoc);
        if (cycleId) {
          markFlashNotifSent('admin', cycleId, 'ended');
        }
        const endedPayload = buildFlashSaleNotification('ended', flashSaleDoc, new Date());
        const summary = await publishPromoNotification(endedPayload);
        notifyToast(
          summary
            ? `Diskon Cepat dimatikan + ucapan terima kasih terkirim (${summary}).`
            : 'Diskon Cepat dimatikan + ucapan terima kasih dibuat di website.'
        );
      } else {
        notifyToast('Diskon Cepat dimatikan.');
      }
    } catch (err) {
      reportAdminError(
        err,
        OperationType.UPDATE,
        `promos/${FLASH_SALE_DOC_ID}`,
        'Gagal mematikan Diskon Cepat.'
      );
    } finally {
      setSavingFlashSale(false);
    }
  };

  const handleDeletePromo = async (p: PromoRecord) => {
    try {
      await deleteDoc(doc(db, 'promos', p.id));
      notifyToast(`Promo ${p.code} dihapus.`);
    } catch (err) {
      reportAdminError(err, OperationType.DELETE, `promos/${p.id}`, `Gagal menghapus promo ${p.code}.`);
    }
  };

  const handleMarkNotifRead = async (n: NotificationRecord) => {
    try {
      await updateDoc(doc(db, 'notifications', n.id), { isRead: true });
    } catch (err) {
      reportAdminError(err, OperationType.UPDATE, `notifications/${n.id}`, 'Gagal menandai notifikasi dibaca.');
    }
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annMessage.trim()) return;
    setSavingAnn(true);
    try {
      const title = annTitle.trim().slice(0, 100);
      const message = annMessage.trim().slice(0, 400);
      await addDoc(collection(db, 'announcements'), {
        title,
        message,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setAnnTitle('');
      setAnnMessage('');
      let pushNote = '';
      if (user && pushSubscriptions.length > 0) {
        const idToken = await user.getIdToken();
        const pushRes = await broadcastWebPushFromAdmin({
          idToken,
          subscriptions: pushSubscriptions.map((s) => ({
            endpoint: s.endpoint,
            p256dh: s.p256dh,
            auth: s.auth,
          })),
          title,
          body: message,
          url: '/',
          tag: `announcement-${Date.now()}`,
        });
        if (pushRes.expiredEndpoints.length > 0) {
          const expiredSet = new Set(pushRes.expiredEndpoints);
          await Promise.allSettled(
            pushSubscriptions
              .filter((s) => expiredSet.has(s.endpoint))
              .map((s) => deleteDoc(doc(db, 'pushSubscriptions', s.id)))
          );
        }
        pushNote = pushRes.configured ? ` (${pushRes.sent} PWA ter-notif)` : '';
      }
      notifyToast(`Pengumuman berhasil dikirim ke website pelanggan${pushNote}.`);
    } catch (err) {
      reportAdminError(err, OperationType.CREATE, 'announcements', 'Gagal mengirim pengumuman.');
    } finally {
      setSavingAnn(false);
    }
  };

  const handleToggleAnnouncement = async (a: AnnouncementRecord) => {
    try {
      await updateDoc(doc(db, 'announcements', a.id), {
        isActive: !a.isActive,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      reportAdminError(err, OperationType.UPDATE, `announcements/${a.id}`, 'Gagal mengubah status pengumuman.');
    }
  };

  const handleDeleteAnnouncement = async (a: AnnouncementRecord) => {
    try {
      await deleteDoc(doc(db, 'announcements', a.id));
      notifyToast('Pengumuman dihapus.');
    } catch (err) {
      reportAdminError(err, OperationType.DELETE, `announcements/${a.id}`, 'Gagal menghapus pengumuman.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedRate = Math.round(Number(priceRateInput));
    if (!Number.isFinite(parsedRate) || parsedRate < 10 || parsedRate > 10000) {
      notifyToast('Harga per Robux harus antara Rp10 hingga Rp10.000.');
      return;
    }

    setSavingSettings(true);
    try {
      const previousRate = settings.pricePerRobux || 150;
      const openHour = normalizeOperatingHour(settingsForm.openHour, 7);
      const closeHour = normalizeOperatingHour(settingsForm.closeHour, 22);
      await setDoc(doc(db, 'settings', 'store'), {
        storeName: settingsForm.storeName.trim() || BRAND_NAME,
        whatsappNumber: settingsForm.whatsappNumber.replace(/\D/g, '') || '62895406016635',
        whatsappGroupUrl: settingsForm.whatsappGroupUrl.trim(),
        isOpen: settingsForm.isOpen,
        storeAnnouncement: settingsForm.storeAnnouncement.trim().slice(0, 300),
        midmanFeeInfo: settingsForm.midmanFeeInfo.trim().slice(0, 600),
        operatingHours:
          settingsForm.operatingHours.trim().slice(0, 100) ||
          buildOperatingHoursLabel(openHour, closeHour),
        openHour,
        closeHour,
        pricePerRobux: parsedRate,
        updatedAt: serverTimestamp(),
      });

      // Keep existing standard robux-* product documents synced when rate changes
      const tierDocs = products.filter((p) => p.id.startsWith('robux-'));
      if (parsedRate !== previousRate && tierDocs.length > 0) {
        const batch = writeBatch(db);
        tierDocs.forEach((p) => {
          batch.update(doc(db, 'products', p.id), {
            price: p.robux * parsedRate,
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
        notifyToast(
          `Pengaturan & ${tierDocs.length} harga paket berhasil disinkronkan ke Rp${parsedRate}/Robux.`
        );
      } else {
        notifyToast('Pengaturan toko berhasil disimpan secara real-time.');
      }
    } catch (err) {
      reportAdminError(err, OperationType.WRITE, 'settings/store', 'Gagal menyimpan pengaturan toko.');
    } finally {
      setSavingSettings(false);
    }
  };

  // Loading auth state
  if (!authReady || checkingRole) {
    return (
      <div className="min-h-screen bg-[#FAF9FC] flex items-center justify-center px-6">
        <p className="text-sm text-[#625874]">Memverifikasi akses admin...</p>
      </div>
    );
  }

  // Unauthenticated or unauthorized view
  if (!user || !isAdminVerified) {
    return (
      <div className="min-h-screen bg-[#FAF9FC] flex flex-col items-center justify-center px-5 py-12">
        <div className="w-full max-w-md bg-white border border-[#E8DFF5] rounded-2xl p-8">
          <div className="mb-6">
            <Link to="/" className="font-display text-lg font-bold text-[#7C5CBF]">
              {settings.storeName || BRAND_NAME}
            </Link>
            <h1 className="font-display text-2xl font-bold text-[#221B30] mt-3">
              Admin Dashboard
            </h1>
            <p className="text-sm text-[#625874] mt-1.5">
              Masuk dengan akun admin terverifikasi untuk mengelola harga, pesanan, dan toko.
            </p>
          </div>

          {user && !isAdminVerified && (
            <div className="mb-5 rounded-xl bg-[#FEF3C7] border border-[#FDE68A] p-4 text-xs text-[#92400E] space-y-2">
              <p className="font-semibold">
                {adminDocSaved ? 'Menunggu persetujuan admin' : 'Akun belum tercatat'}
              </p>
              <p>
                {adminDocSaved ? (
                  <>
                    Akun <span className="font-mono">{user.email}</span> sudah tercatat dengan
                    status <span className="font-mono font-semibold">pending</span>. Hubungi pemilik
                    toko untuk mengubah <span className="font-mono">role</span> menjadi{' '}
                    <span className="font-mono">admin</span>.
                  </>
                ) : (
                  <>
                    Akun <span className="font-mono">{user.email}</span> belum berhasil tersimpan ke
                    koleksi <span className="font-mono">admins</span>.
                  </>
                )}
              </p>
              <p className="font-mono text-[11px] break-all text-[#78350F]">UID: {user.uid}</p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                {!adminDocSaved && (
                  <button
                    type="button"
                    onClick={() => void syncAdminProfile(user)}
                    className="underline font-semibold cursor-pointer"
                  >
                    Coba simpan ulang
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="underline font-medium cursor-pointer"
                >
                  Keluar dan ganti akun
                </button>
              </div>
            </div>
          )}

          {authError && (
            <div className="mb-5 rounded-xl bg-[#FEE2E2] p-3.5 text-xs text-[#991B1B]">
              {authError}
            </div>
          )}

          <button
            type="button"
            disabled={authLoading}
            onClick={handleGoogleLogin}
            className="w-full py-2.5 px-4 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {authLoading ? 'Menghubungkan...' : 'Masuk dengan Google'}
          </button>

          <p className="mt-4 text-center text-[11px] text-[#877D99] leading-relaxed">
            Hanya akun Google admin yang terdaftar yang dapat membuka dashboard ini.
          </p>

          <p className="mt-6 text-center text-xs text-[#625874]">
            <Link to="/" className="hover:text-[#7C5CBF] underline">
              Kembali ke Website Toko
            </Link>
          </p>
        </div>
      </div>
    );
  }

  const navItems: { id: AdminTab; label: string; icon: typeof LayoutDashboard; badge?: number }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'orders', label: 'Pesanan', icon: ShoppingBag, badge: stats.paid || stats.pending || undefined },
    { id: 'products', label: 'Produk', icon: Package },
    { id: 'promos', label: 'Promo', icon: Tag },
    {
      id: 'notifications',
      label: 'Notifikasi',
      icon: Bell,
      badge: unreadNotifCount || undefined,
    },
    { id: 'settings', label: 'Pengaturan', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-[#FAF9FC] text-[#221B30] flex flex-col lg:flex-row">
      {/* Toast feedback */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 text-white text-sm px-4 py-3 rounded-xl flex items-center gap-2 shadow-lg max-w-md ${
            toast.variant === 'error' ? 'bg-[#991B1B]' : 'bg-[#221B30]'
          }`}
          role={toast.variant === 'error' ? 'alert' : 'status'}
        >
          {toast.variant === 'error' ? (
            <AlertCircle className="w-4 h-4 text-[#FECACA] shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-[#B296E0] shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Sidebar */}
      <aside className="lg:w-64 lg:min-h-screen bg-white border-b lg:border-b-0 lg:border-r border-[#E8DFF5] flex flex-col shrink-0">
        <div className="px-6 py-5 border-b border-[#E8DFF5] flex items-center justify-between lg:block">
          <div>
            <Link to="/" className="font-display text-lg font-bold text-[#221B30]">
              {settings.storeName || BRAND_NAME}
            </Link>
            <p className="text-xs text-[#625874]">Admin Panel</p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="lg:hidden inline-flex items-center gap-1.5 text-xs text-[#625874] hover:text-[#221B30] cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Keluar
          </button>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#EDE7F8] text-[#543991]'
                    : 'text-[#625874] hover:bg-[#FAF9FC] hover:text-[#221B30]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span className="font-mono text-xs text-[#7C5CBF] tabular-nums">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block mt-auto p-5 border-t border-[#E8DFF5] space-y-3">
          <div className="text-xs">
            <p className="font-medium text-[#221B30] truncate">{user.displayName || 'Admin'}</p>
            <p className="text-[#625874] truncate">{user.email}</p>
          </div>
          <div className="flex items-center justify-between text-xs">
            <Link to="/" className="text-[#7C5CBF] hover:underline">
              Lihat Toko
            </Link>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1 text-[#625874] hover:text-[#221B30] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0">
        <header className="bg-white border-b border-[#E8DFF5] px-6 py-4 flex items-center justify-between gap-4">
          <h1 className="font-display text-lg font-bold text-[#221B30] capitalize">
            {activeTab === 'dashboard'
              ? 'Ringkasan Toko'
              : activeTab === 'orders'
                ? 'Manajemen Pesanan'
                : activeTab === 'products'
                  ? 'Manajemen Produk'
                  : activeTab === 'promos'
                    ? 'Diskon Cepat & Promo'
                    : activeTab === 'notifications'
                      ? 'Notifikasi & Pengumuman'
                      : 'Pengaturan Toko'}
          </h1>
          <span className="text-xs font-medium text-[#625874] whitespace-nowrap">
            Status Toko: {settings.isOpen ? 'Buka' : 'Tutup'}
          </span>
        </header>

        <div className="p-6 max-w-6xl space-y-6">
          {stats.needsReview > 0 && (
            <div className="bg-[#FEE2E2] border border-[#FECACA] rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-[#991B1B] shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-bold text-[#7F1D1D]">
                    {stats.needsReview} pesanan perlu review manual
                  </p>
                  <p className="text-xs text-[#991B1B] mt-0.5">
                    Ada pembayaran QRIS (settlement) yang masuk setelah order berstatus Cancelled.
                    Tinjau untuk kirim Robux manual atau proses refund.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('orders');
                  setOrderStatusFilter('REVIEW');
                }}
                className="px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] shrink-0 cursor-pointer"
              >
                Lihat Pesanan Review
              </button>
            </div>
          )}

          {latestOrderAlert && (
            <div className="bg-[#EDE7F8] border border-[#CBB8EE] rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Bell className="w-5 h-5 text-[#543991] shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-bold text-[#221B30]">
                    {latestOrderAlert.needsReview
                      ? `PERLU REVIEW: ${latestOrderAlert.orderId}`
                      : latestOrderAlert.status === 'Paid'
                        ? `Pembayaran Diterima (PAID): ${latestOrderAlert.orderId}`
                        : `Pesanan Baru Masuk: ${latestOrderAlert.orderId}`}
                  </p>
                  <p className="text-xs text-[#403652] mt-0.5">
                    @{latestOrderAlert.robloxUsername}{' '}
                    {latestOrderAlert.needsReview
                      ? 'membayar setelah status Cancelled —'
                      : latestOrderAlert.status === 'Paid'
                        ? 'telah melunasi'
                        : 'memesan'}{' '}
                    {latestOrderAlert.robux} Robux ({formatIDR(latestOrderAlert.price)})
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    openEditOrder(latestOrderAlert);
                    setLatestOrderAlert(null);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-[#7C5CBF] text-white text-xs font-semibold hover:bg-[#6A4BAE] cursor-pointer"
                >
                  Kelola Pesanan
                </button>
                <button
                  type="button"
                  onClick={() => setLatestOrderAlert(null)}
                  className="px-2.5 py-2 rounded-xl text-xs text-[#625874] hover:bg-white/60 cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {completedWaTarget && (
            <div className="bg-[#ECFDF5] border border-[#A7F3D0] rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#166534] shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-[#14532D]">
                    {completedWaTarget.orderId} selesai — pesan otomatis ke WhatsApp @
                    {completedWaTarget.username} ({completedWaTarget.phone})
                  </p>
                  <p className="text-xs text-[#166534] mt-0.5">
                    Jika tab WhatsApp tidak terbuka otomatis karena blokir pop-up, klik tombol di
                    samping.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={completedWaTarget.waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#166534] text-white text-xs font-semibold hover:bg-[#14532D]"
                >
                  Kirim WhatsApp
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setCompletedWaTarget(null)}
                  className="p-1.5 rounded-lg text-[#166534] hover:bg-[#DCFCE7] cursor-pointer"
                  aria-label="Tutup"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* TAB 1: DASHBOARD */}
          {activeTab === 'dashboard' && (
            <>
              <div className="bg-white border border-[#E8DFF5] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-[#221B30]">
                    Notifikasi Order Langsung di HP / PWA
                  </p>
                  <p className="text-xs text-[#625874] mt-0.5">
                    Status izin:{' '}
                    <span className="font-medium text-[#403652]">
                      {notifPerm === 'granted'
                        ? 'Aktif (siap berbunyi & muncul di HP)'
                        : notifPerm === 'denied'
                          ? 'Diblokir di pengaturan browser'
                          : notifPerm === 'unsupported'
                            ? 'Tidak didukung browser ini'
                            : 'Belum diaktifkan'}
                    </span>
                  </p>
                  <p className="text-[11px] text-[#877D99] mt-1">
                    Biarkan halaman admin atau aplikasi PWA tetap terbuka di tab latar belakang agar
                    suara & notifikasi order masuk langsung muncul.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <PWAInstallButton label="Install di HP" variant="subtle" />
                  {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
                    <button
                      type="button"
                      onClick={async () => {
                        playOrderAlertSound();
                        const res = await requestNotificationPermission();
                        setNotifPerm(res);
                        if (res === 'granted') {
                          const displayBrand =
                            !settings.storeName ||
                            settings.storeName === 'IrmaStore' ||
                            settings.storeName === 'ArmetStore'
                              ? BRAND_NAME
                              : settings.storeName;
                          await showBrowserNotification(
                            `Notifikasi ${displayBrand} Aktif`,
                            'Pesanan baru akan muncul langsung di HP Anda saat halaman admin atau PWA aktif.',
                            {
                              url: '/admin',
                              tag: 'admin-notif-enabled',
                              playSound: true,
                              requireInteraction: true,
                            }
                          );
                        }
                      }}
                      className="px-4 py-2 rounded-xl bg-[#7C5CBF] text-white text-xs font-semibold hover:bg-[#6A4BAE] transition-colors cursor-pointer"
                    >
                      Aktifkan Notifikasi HP
                    </button>
                  )}
                  {notifPerm === 'granted' && (
                    <button
                      type="button"
                      onClick={() => {
                        playOrderAlertSound();
                        const displayBrand =
                          !settings.storeName ||
                          settings.storeName === 'IrmaStore' ||
                          settings.storeName === 'ArmetStore'
                            ? BRAND_NAME
                            : settings.storeName;
                        void showBrowserNotification(
                          `Test Notifikasi ${displayBrand}`,
                          'Ini contoh notifikasi pesanan baru yang akan muncul di HP Anda.',
                          {
                            url: '/admin',
                            tag: 'admin-notif-test',
                            playSound: true,
                            requireInteraction: true,
                          }
                        );
                      }}
                      className="px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-xs font-medium text-[#543991] hover:bg-[#F3EFFA] transition-colors cursor-pointer"
                    >
                      Test Notifikasi
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                {[
                  { label: 'Total Pesanan', val: stats.total, color: 'text-[#221B30]' },
                  { label: 'Pending', val: stats.pending, color: 'text-[#92400E]' },
                  { label: 'Paid (Siap Kirim)', val: stats.paid, color: 'text-[#1E40AF]' },
                  { label: 'Diproses', val: stats.processing, color: 'text-[#543991]' },
                  { label: 'Selesai', val: stats.completed, color: 'text-[#166534]' },
                  { label: 'Dibatalkan', val: stats.cancelled, color: 'text-[#991B1B]' },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-white border border-[#E8DFF5] rounded-xl p-5"
                  >
                    <p className="text-xs text-[#625874]">{kpi.label}</p>
                    <p className={`font-accent-mono text-2xl font-semibold mt-2 ${kpi.color}`}>
                      {kpi.val}
                    </p>
                  </div>
                ))}
              </div>

              <div className="bg-white border border-[#E8DFF5] rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-[#E8DFF5] flex items-center justify-between">
                  <h2 className="font-display text-base font-semibold text-[#221B30]">
                    Pesanan Terbaru
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('orders')}
                    className="text-xs font-medium text-[#7C5CBF] hover:underline cursor-pointer"
                  >
                    Lihat semua
                  </button>
                </div>

                {orders.length === 0 ? (
                  <div className="p-10 text-center text-sm text-[#625874]">
                    Belum ada pesanan masuk. Pesanan dari website pelanggan akan muncul otomatis di
                    sini.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-[#FAF9FC] text-xs text-[#625874] border-b border-[#E8DFF5]">
                        <tr>
                          <th className="px-6 py-3 font-medium">Order ID</th>
                          <th className="px-6 py-3 font-medium">Username</th>
                          <th className="px-6 py-3 font-medium">Paket</th>
                          <th className="px-6 py-3 font-medium text-right">Harga</th>
                          <th className="px-6 py-3 font-medium">Status</th>
                          <th className="px-6 py-3 font-medium text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E8DFF5]">
                        {orders.slice(0, 6).map((o) => (
                          <tr key={o.id} className="hover:bg-[#FAF9FC]">
                            <td className="px-6 py-3 font-accent-mono text-xs text-[#221B30]">
                              {o.orderId}
                            </td>
                            <td className="px-6 py-3 font-medium text-[#221B30]">
                              {o.robloxUsername}
                            </td>
                            <td className="px-6 py-3 font-accent-mono text-[#403652]">
                              {o.robux} Robux
                            </td>
                            <td className="px-6 py-3 text-right font-accent-mono text-[#221B30]">
                              {formatIDR(o.price)}
                            </td>
                            <td className="px-6 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-block text-xs font-medium px-2 py-0.5 rounded-md ${getStatusStyle(
                                    o.status
                                  )}`}
                                >
                                  {o.status}
                                </span>
                                {o.needsReview && (
                                  <span className="inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#FEE2E2] text-[#991B1B] border border-[#FECACA]">
                                    PERLU REVIEW
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-6 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => openEditOrder(o)}
                                className="text-xs font-medium text-[#7C5CBF] hover:underline cursor-pointer"
                              >
                                Kelola
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {/* TAB 2: ORDERS */}
          {activeTab === 'orders' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-[#877D99] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Cari Order ID atau Username..."
                    className="w-full pl-10 pr-4 py-2 rounded-xl border border-[#E8DFF5] bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-[#F3EFFA] rounded-lg overflow-x-auto">
                  {(['ALL', 'REVIEW', 'Pending', 'Paid', 'Processing', 'Completed', 'Cancelled'] as const).map(
                    (st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setOrderStatusFilter(st)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          orderStatusFilter === st
                            ? st === 'REVIEW'
                              ? 'bg-[#FEE2E2] text-[#991B1B] shadow-xs'
                              : 'bg-white text-[#221B30] shadow-xs'
                            : st === 'REVIEW' && stats.needsReview > 0
                              ? 'text-[#991B1B] font-semibold'
                              : 'text-[#625874] hover:text-[#221B30]'
                        }`}
                      >
                        {st === 'ALL'
                          ? 'Semua'
                          : st === 'REVIEW'
                            ? `Perlu Review (${stats.needsReview})`
                            : st}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl bg-[#FEF3C7] border border-[#FDE68A] px-4 py-3 text-xs text-[#92400E]">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  <strong>Pengingat Verifikasi:</strong> Cocokkan <strong>Order ID</strong> dan
                  pastikan status pesanan di panel ini <strong>Paid</strong> sebelum mengirim Robux.{' '}
                  <strong>Jangan percaya screenshot pembayaran saja.</strong>
                </p>
              </div>

              <div className="bg-white border border-[#E8DFF5] rounded-2xl overflow-hidden">
                {filteredOrders.length === 0 ? (
                  <div className="p-10 text-center text-sm text-[#625874]">
                    Tidak ada pesanan yang cocok dengan filter ini.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-[#FAF9FC] text-xs text-[#625874] border-b border-[#E8DFF5]">
                        <tr>
                          <th className="px-5 py-3 font-medium">Order ID</th>
                          <th className="px-5 py-3 font-medium">Username</th>
                          <th className="px-5 py-3 font-medium">WhatsApp</th>
                          <th className="px-5 py-3 font-medium">Paket</th>
                          <th className="px-5 py-3 font-medium text-right">Harga</th>
                          <th className="px-5 py-3 font-medium">Status</th>
                          <th className="px-5 py-3 font-medium text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E8DFF5]">
                        {filteredOrders.map((o) => {
                          const realPhone = privatePhones[o.id];
                          return (
                            <tr key={o.id} className="hover:bg-[#FAF9FC]">
                              <td className="px-5 py-3 font-accent-mono text-xs text-[#221B30]">
                                <div>{o.orderId}</div>
                                <div className="text-[11px] font-sans text-[#877D99]">
                                  {formatTimestamp(o.createdAt)}
                                </div>
                              </td>
                              <td className="px-5 py-3 font-medium text-[#221B30]">
                                {o.robloxUsername}
                              </td>
                              <td className="px-5 py-3 font-mono text-xs text-[#403652]">
                                {realPhone || o.maskedWhatsapp}
                              </td>
                              <td className="px-5 py-3 font-accent-mono text-[#403652]">
                                {o.robux} Robux
                              </td>
                              <td className="px-5 py-3 text-right font-accent-mono text-[#221B30]">
                                {formatIDR(o.price)}
                              </td>
                              <td className="px-5 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-block text-xs font-medium px-2 py-0.5 rounded-md ${getStatusStyle(
                                      o.status
                                    )}`}
                                  >
                                    {o.status}
                                  </span>
                                  {o.needsReview && (
                                    <span className="inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#FEE2E2] text-[#991B1B] border border-[#FECACA]">
                                      PERLU REVIEW
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-5 py-3 text-right whitespace-nowrap space-x-3">
                                {validateCustomerWhatsappForDelivery(realPhone).valid ? (
                                  <a
                                    href={buildAdminFollowUpUrl({
                                      customerPhone: realPhone,
                                      orderId: o.orderId,
                                      username: o.robloxUsername,
                                      robux: o.robux,
                                      price: o.price,
                                      status: o.status,
                                      adminNote: o.adminNote,
                                    })}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-xs font-medium text-[#166534] hover:underline"
                                  >
                                    WA
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                ) : (
                                  <span className="text-[11px] text-[#991B1B]">
                                    WA tidak terdaftar
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditOrder(o)}
                                  className="text-xs font-medium text-[#7C5CBF] hover:underline cursor-pointer"
                                >
                                  Ubah
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: PRODUCTS */}
          {activeTab === 'products' && (
            <div className="space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-[#F3EFFA] rounded-lg overflow-x-auto w-fit">
                  {(
                    [
                      { id: 'ALL', label: 'Semua' },
                      { id: 'cheap', label: 'Murah (10–100R)' },
                      { id: 'mid', label: 'Sedang (150–500R)' },
                      { id: 'expensive', label: 'Mahal (550–2000R)' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setProductTierFilter(t.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        productTierFilter === t.id
                          ? 'bg-white text-[#221B30] shadow-xs'
                          : 'text-[#625874] hover:text-[#221B30]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingProduct}
                    onClick={() => handleSeedProductsByTier(productTierFilter)}
                    className="px-4 py-2 rounded-xl border border-[#E8DFF5] bg-white text-sm font-medium text-[#543991] hover:bg-[#F3EFFA] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {savingProduct
                      ? 'Menyimpan...'
                      : productTierFilter === 'cheap'
                        ? 'Isi Paket Murah'
                        : productTierFilter === 'mid'
                          ? 'Isi Paket Sedang'
                          : productTierFilter === 'expensive'
                            ? 'Isi Paket Mahal'
                            : 'Isi Semua (10R–2000R)'}
                  </button>
                  <button
                    type="button"
                    onClick={openNewProductModal}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Tambah Paket
                  </button>
                </div>
              </div>

              <div className="bg-white border border-[#E8DFF5] rounded-2xl overflow-hidden">
                {filteredProducts.length === 0 ? (
                  <div className="p-10 text-center space-y-3">
                    <p className="text-sm text-[#625874]">
                      Belum ada paket pada kategori ini di database Firestore.
                    </p>
                    <button
                      type="button"
                      disabled={savingProduct}
                      onClick={() => handleSeedProductsByTier(productTierFilter)}
                      className="px-5 py-2.5 rounded-xl bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {savingProduct
                        ? 'Menyimpan...'
                        : productTierFilter === 'cheap'
                          ? 'Isi Paket Murah (10–100R)'
                          : productTierFilter === 'mid'
                            ? 'Isi Paket Sedang (150–500R)'
                            : productTierFilter === 'expensive'
                              ? 'Isi Paket Mahal (550–2000R)'
                              : 'Isi Semua (10R–2000R)'}
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-[#FAF9FC] text-xs text-[#625874] border-b border-[#E8DFF5]">
                        <tr>
                          <th className="px-5 py-3 font-medium">Urutan</th>
                          <th className="px-5 py-3 font-medium">Paket</th>
                          <th className="px-5 py-3 font-medium text-right">Robux</th>
                          <th className="px-5 py-3 font-medium text-right">Harga</th>
                          <th className="px-5 py-3 font-medium">Status</th>
                          <th className="px-5 py-3 font-medium text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E8DFF5]">
                        {filteredProducts.map((p) => (
                          <tr key={p.id} className="hover:bg-[#FAF9FC]">
                            <td className="px-5 py-3 font-mono text-xs text-[#625874]">
                              {p.sortOrder}
                            </td>
                            <td className="px-5 py-3">
                              <p className="font-medium text-[#221B30]">{p.name}</p>
                              <p className="text-xs text-[#625874] max-w-xs truncate">
                                {p.description}
                              </p>
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-[#403652]">
                              {p.robux}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums font-medium text-[#221B30]">
                              {formatIDR(p.price)}
                            </td>
                            <td className="px-5 py-3">
                              <button
                                type="button"
                                onClick={() => handleToggleProduct(p)}
                                className={`text-xs font-medium px-2.5 py-1 rounded-md cursor-pointer ${
                                  p.isActive
                                    ? 'bg-[#DCFCE7] text-[#166534]'
                                    : 'bg-[#F3EFFA] text-[#625874]'
                                }`}
                              >
                                {p.isActive ? 'Aktif' : 'Nonaktif'}
                              </button>
                            </td>
                            <td className="px-5 py-3 text-right whitespace-nowrap space-x-2">
                              <button
                                type="button"
                                onClick={() => openEditProductModal(p)}
                                aria-label="Edit produk"
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-[#625874] hover:bg-[#F3EFFA] hover:text-[#221B30] cursor-pointer"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteProduct(p)}
                                aria-label="Hapus produk"
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-[#991B1B] hover:bg-[#FEE2E2] cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB: PROMO CODES */}
          {activeTab === 'promos' && (
            <div className="space-y-6">
              {/* DISKON CEPAT (auto-applied flash sale singleton) */}
              <form
                onSubmit={handleActivateFlashSale}
                className="bg-white border border-[#E8DFF5] rounded-2xl p-5 sm:p-6 space-y-5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#F3EFFA] text-[#7C5CBF] flex items-center justify-center shrink-0">
                      <Zap className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="font-display text-base font-bold text-[#221B30] uppercase tracking-wide">
                        Diskon Cepat
                      </h2>
                      <p className="text-xs text-[#625874] mt-0.5">
                        Turunkan harga otomatis di toko tanpa kode. Hanya 1 diskon cepat aktif
                        pada satu waktu.
                      </p>
                    </div>
                  </div>
                  <span
                    className={`font-accent-mono inline-flex items-center self-start sm:self-center text-xs font-medium px-2.5 py-1 rounded-md shrink-0 ${
                      flashSaleActiveNow
                        ? 'bg-[#DCFCE7] text-[#166534]'
                        : flashSalePendingStart || flashSaleExpired
                          ? 'bg-[#FEF3C7] text-[#92400E]'
                          : 'bg-[#F3EFFA] text-[#625874]'
                    }`}
                  >
                    {flashSaleActiveNow && flashSaleDoc
                      ? `Aktif ${flashSaleDoc.discountValue}% · ${formatFlashSaleEndText(flashSaleDoc.endsAt, new Date(flashNowMs))}`
                      : flashSalePendingStart
                        ? 'Menunggu mulai...'
                        : flashSaleExpired
                          ? 'Sudah berakhir'
                          : 'Nonaktif'}
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  <div className="lg:col-span-7 space-y-4">
                    {/* Diskon % */}
                    <div>
                      <label
                        htmlFor="flash-sale-percent"
                        className="block text-xs font-medium text-[#403652] mb-1.5"
                      >
                        Diskon (%)
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5">
                          {[10, 15, 20].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setFlashPercent(String(preset))}
                              className={`px-3 py-2 rounded-xl text-xs font-mono font-semibold transition-colors cursor-pointer ${
                                Number(flashPercent) === preset
                                  ? 'bg-[#7C5CBF] text-white'
                                  : 'bg-[#F3EFFA] text-[#403652] hover:bg-[#E8DFF5]'
                              }`}
                            >
                              {preset}%
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            id="flash-sale-percent"
                            type="number"
                            required
                            min={FLASH_SALE_MIN_PERCENT}
                            max={FLASH_SALE_MAX_PERCENT}
                            value={flashPercent}
                            onChange={(e) => setFlashPercent(e.target.value)}
                            className="w-20 px-3 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono font-semibold text-[#221B30] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                          />
                          <span className="text-sm font-semibold text-[#625874]">%</span>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#877D99] mt-1">
                        Pilih tombol cepat atau ketik bebas ({FLASH_SALE_MIN_PERCENT}–{FLASH_SALE_MAX_PERCENT}%).
                      </p>
                    </div>

                    {/* Berlaku untuk */}
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-[#403652]">Berlaku untuk</p>
                      <div className="flex flex-wrap gap-4 text-sm text-[#221B30]">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="flash-scope"
                            checked={flashScope === 'all'}
                            onChange={() => setFlashScope('all')}
                            className="accent-[#7C5CBF]"
                          />
                          <span>Semua paket</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="flash-scope"
                            checked={flashScope === 'specific'}
                            onChange={() => setFlashScope('specific')}
                            className="accent-[#7C5CBF]"
                          />
                          <span>Paket tertentu</span>
                        </label>
                      </div>

                      {flashScope === 'specific' && (
                        <div className="rounded-xl bg-[#FAF9FC] border border-[#E8DFF5] p-3 space-y-2">
                          <div className="flex flex-wrap gap-1.5">
                            {promoCatalogOptions.map((opt) => {
                              const selected = flashTargetRobux.includes(opt.robux);
                              return (
                                <button
                                  key={opt.robux}
                                  type="button"
                                  onClick={() => handleToggleFlashTargetRobux(opt.robux)}
                                  className={`px-2.5 py-1 rounded-lg text-xs font-mono font-medium transition-colors cursor-pointer tabular-nums ${
                                    selected
                                      ? 'bg-[#7C5CBF] text-white'
                                      : 'bg-white border border-[#E8DFF5] text-[#403652] hover:bg-[#F3EFFA]'
                                  }`}
                                >
                                  {opt.robux}R
                                </button>
                              );
                            })}
                          </div>
                          <p className="text-[11px] text-[#625874]">
                            {flashTargetRobux.length === 0
                              ? 'Belum ada paket dipilih.'
                              : `${flashTargetRobux.length} paket dipilih: ${flashTargetRobux
                                  .slice()
                                  .sort((a, b) => a - b)
                                  .map((r) => `${r}R`)
                                  .join(', ')}`}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Berakhir */}
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-[#403652]">Berakhir</p>
                      <div className="flex flex-wrap gap-4 text-sm text-[#221B30]">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="flash-end"
                            checked={flashEndMode === 'today'}
                            onChange={() => setFlashEndMode('today')}
                            className="accent-[#7C5CBF]"
                          />
                          <span>Hari ini jam 23.59 WIB</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="flash-end"
                            checked={flashEndMode === 'custom'}
                            onChange={() => setFlashEndMode('custom')}
                            className="accent-[#7C5CBF]"
                          />
                          <span>Pilih tanggal &amp; jam WIB</span>
                        </label>
                      </div>

                      {flashEndMode === 'custom' && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="date"
                            required
                            value={flashEndDate}
                            onChange={(e) => setFlashEndDate(e.target.value)}
                            className="px-3 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono text-[#221B30] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                          />
                          <input
                            type="time"
                            required
                            value={flashEndTime}
                            onChange={(e) => setFlashEndTime(e.target.value)}
                            className="px-3 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono text-[#221B30] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                          />
                          <span className="text-xs font-medium text-[#625874]">WIB</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Pratinjau & Aksi */}
                  <div className="lg:col-span-5 flex flex-col justify-between gap-4">
                    <div className="rounded-xl bg-[#FAF9FC] border border-[#E8DFF5] p-4 space-y-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#7C5CBF]">
                        Pratinjau Harga
                      </p>
                      {flashPreviewItems.length === 0 ? (
                        <p className="text-xs text-[#625874]">
                          Pilih minimal 1 paket untuk melihat pratinjau.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {flashPreviewItems.map((item) => (
                            <div
                              key={item.robux}
                              className="flex items-center justify-between gap-2 text-xs tabular-nums"
                            >
                              <span className="font-mono font-semibold text-[#221B30]">
                                {item.robux} R
                              </span>
                              <div className="flex items-center gap-1.5 font-mono">
                                <span className="text-[#877D99] line-through">
                                  {formatIDR(item.originalPrice)}
                                </span>
                                <span className="text-[#625874]">→</span>
                                <span className="text-sm font-bold text-[#7C5CBF]">
                                  {formatIDR(item.finalPrice)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl bg-[#F3EFFA]/70 border border-[#E8DFF5] p-3.5 space-y-2.5">
                      <label className="flex items-start gap-2.5 text-xs text-[#221B30] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoNotifyPromo}
                          onChange={(e) => setAutoNotifyPromo(e.target.checked)}
                          className="mt-0.5 accent-[#7C5CBF]"
                        />
                        <span className="leading-relaxed">
                          <strong className="font-semibold">
                            Otomatis kirim notifikasi website &amp; PWA
                          </strong>
                          <br />
                          <span className="text-[#625874]">
                            Saat aktif, saat hampir habis (&ldquo;{FLASH_SALE_ENDING_SOON_TEXT}&rdquo;),
                            dan ucapan terima kasih saat berakhir.
                          </span>
                        </span>
                      </label>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#625874] pt-1 border-t border-[#E8DFF5]">
                        <span className="tabular-nums">
                          {pushSubscriptions.length} perangkat PWA terdaftar ·{' '}
                          {pushServerConfigured === true
                            ? 'Web Push server aktif'
                            : pushServerConfigured === false
                              ? 'Web Push perlu VAPID di server'
                              : 'Memeriksa Web Push...'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveTab('notifications')}
                          className="font-medium text-[#7C5CBF] hover:underline cursor-pointer"
                        >
                          Kelola Notifikasi →
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="submit"
                        disabled={savingFlashSale}
                        className="flex-1 min-w-[160px] py-2.5 px-4 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        {savingFlashSale ? 'Menyimpan...' : 'Aktifkan Diskon'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDisableFlashSale()}
                        disabled={savingFlashSale || !flashSaleDoc?.isActive}
                        className="py-2.5 px-4 rounded-xl border border-[#E8DFF5] bg-white text-sm font-medium text-[#403652] hover:bg-[#F3EFFA] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        Matikan
                      </button>
                    </div>

                    {flashSaleActiveNow && (
                      <button
                        type="button"
                        disabled={sendingFlashAlert}
                        onClick={() => void handleSendFlashEndingSoonNow()}
                        className="w-full py-2 px-3 rounded-xl border border-[#FDE68A] bg-[#FEF3C7] text-xs font-semibold text-[#92400E] hover:bg-[#FDE68A]/70 disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        {sendingFlashAlert
                          ? 'Mengirim pengingat...'
                          : 'Kirim Pengingat "Hampir Habis" Sekarang'}
                      </button>
                    )}
                  </div>
                </div>
              </form>

              {regularPromos.length > 0 && (
                <div className="bg-white border border-[#E8DFF5] rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#E8DFF5] flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#221B30]">
                      Daftar Kode Promo ({regularPromos.length})
                    </h3>
                  </div>

                  <div className="divide-y divide-[#E8DFF5]">
                    {regularPromos.map((p) => {
                      const hasTargets = Array.isArray(p.targetRobux) && p.targetRobux.length > 0;
                      const rate = settings.pricePerRobux || 150;
                      const targetSummary = hasTargets
                        ? p.targetRobux!
                            .slice()
                            .sort((a, b) => a - b)
                            .map((r) => {
                              const orig =
                                promoCatalogOptions.find((o) => o.robux === r)?.price ?? r * rate;
                              const disc = calculatePromoDiscount(orig, p);
                              return `Khusus ${r}R: ${formatIDR(orig)} → ${formatIDR(orig - disc)}`;
                            })
                            .join(', ')
                        : p.minOrder > 0
                          ? `Minimal order ${formatIDR(p.minOrder)}`
                          : 'Berlaku untuk semua paket';

                      return (
                        <div key={p.id} className="p-5 flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <p className="font-accent-mono text-sm font-bold text-[#221B30]">{p.code}</p>
                            <p className="font-accent-mono text-xs text-[#625874] mt-0.5">
                              {p.discountType === 'percent'
                                ? `Diskon ${p.discountValue}%${
                                    p.maxDiscount > 0 ? ` (maks. ${formatIDR(p.maxDiscount)})` : ''
                                  }`
                                : `Potongan ${formatIDR(p.discountValue)}`}
                              {' · '}
                              <span className="text-[#543991] font-medium">{targetSummary}</span>
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleTogglePromo(p)}
                              className={`text-xs font-medium px-2.5 py-1 rounded-md cursor-pointer ${
                                p.isActive
                                  ? 'bg-[#DCFCE7] text-[#166534]'
                                  : 'bg-[#F3EFFA] text-[#625874]'
                              }`}
                            >
                              {p.isActive ? 'Aktif' : 'Nonaktif'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePromo(p)}
                              aria-label="Hapus promo"
                              className="p-1.5 rounded-lg text-[#991B1B] hover:bg-[#FEE2E2] cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: NOTIFICATIONS & ANNOUNCEMENTS */}
          {activeTab === 'notifications' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-semibold text-[#221B30]">
                    Notifikasi Pesanan Masuk
                  </h2>
                  {notifPerm === 'default' && (
                    <button
                      type="button"
                      onClick={async () => setNotifPerm(await requestNotificationPermission())}
                      className="text-xs font-medium text-[#7C5CBF] hover:underline cursor-pointer"
                    >
                      Aktifkan izin browser
                    </button>
                  )}
                </div>

                <div className="bg-white border border-[#E8DFF5] rounded-2xl divide-y divide-[#E8DFF5]">
                  {notifications.length === 0 ? (
                    <p className="p-8 text-center text-sm text-[#625874]">
                      Belum ada notifikasi admin.
                    </p>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`p-4 flex items-start justify-between gap-3 ${
                          n.isRead ? 'bg-white' : 'bg-[#FAF9FC]'
                        }`}
                      >
                        <div>
                          <p className="text-sm font-semibold text-[#221B30]">{n.title}</p>
                          <p className="text-xs text-[#625874] mt-0.5">{n.message}</p>
                          <p className="text-[11px] text-[#877D99] mt-1">
                            {formatTimestamp(n.createdAt)}
                          </p>
                        </div>
                        {!n.isRead && (
                          <button
                            type="button"
                            onClick={() => handleMarkNotifRead(n)}
                            className="text-xs font-medium text-[#7C5CBF] hover:underline shrink-0 cursor-pointer"
                          >
                            Tandai dibaca
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="lg:col-span-6 space-y-4">
                <h2 className="font-display text-base font-semibold text-[#221B30] flex items-center gap-2">
                  <Megaphone className="w-4 h-4 text-[#7C5CBF]" />
                  Kirim Pengumuman ke Pelanggan
                </h2>

                <form
                  onSubmit={handleCreateAnnouncement}
                  className="bg-white border border-[#E8DFF5] rounded-2xl p-5 space-y-4"
                >
                  <div>
                    <label className="block text-xs font-medium text-[#403652] mb-1">
                      Judul Pengumuman
                    </label>
                    <input
                      type="text"
                      required
                      value={annTitle}
                      onChange={(e) => setAnnTitle(e.target.value)}
                      placeholder="Contoh: Restock Robux Minggu Ini"
                      maxLength={100}
                      className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#403652] mb-1">
                      Isi Pesan
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={annMessage}
                      onChange={(e) => setAnnMessage(e.target.value)}
                      placeholder="Tulis pengumuman yang akan tampil real-time di website pelanggan..."
                      maxLength={400}
                      className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingAnn}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {savingAnn ? 'Mengirim...' : 'Publikasikan Pengumuman'}
                  </button>
                </form>

                {announcements.length > 0 && (
                  <div className="bg-white border border-[#E8DFF5] rounded-2xl divide-y divide-[#E8DFF5]">
                    {announcements.map((a) => (
                      <div key={a.id} className="p-4 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-[#221B30]">{a.title}</p>
                            <p className="text-xs text-[#625874] mt-0.5">{a.message}</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleToggleAnnouncement(a)}
                              className={`text-xs px-2 py-0.5 rounded-md cursor-pointer ${
                                a.isActive
                                  ? 'bg-[#DCFCE7] text-[#166534]'
                                  : 'bg-[#F3EFFA] text-[#625874]'
                              }`}
                            >
                              {a.isActive ? 'Aktif' : 'Arsip'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteAnnouncement(a)}
                              className="text-[#991B1B] hover:bg-[#FEE2E2] p-1 rounded cursor-pointer"
                              aria-label="Hapus pengumuman"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: SETTINGS */}
          {activeTab === 'settings' && (
            <form
              onSubmit={handleSaveSettings}
              className="bg-white border border-[#E8DFF5] rounded-2xl p-6 max-w-2xl space-y-5"
            >
              <div className="flex items-center justify-between pb-4 border-b border-[#E8DFF5]">
                <div>
                  <p className="text-sm font-semibold text-[#221B30]">Status Operasional Toko</p>
                  <p className="text-xs text-[#625874]">
                    Jika ditutup, pelanggan tidak dapat mengirim pesanan baru.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setSettingsForm((prev) => ({ ...prev, isOpen: !prev.isOpen }))
                  }
                  className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    settingsForm.isOpen
                      ? 'bg-[#DCFCE7] text-[#166534]'
                      : 'bg-[#FEE2E2] text-[#991B1B]'
                  }`}
                >
                  {settingsForm.isOpen ? 'Toko Buka' : 'Toko Tutup'}
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#403652] mb-1">
                  Nama Toko (tampil di footer & website luar)
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={settingsForm.storeName}
                  onChange={(e) =>
                    setSettingsForm((prev) => ({ ...prev, storeName: e.target.value }))
                  }
                  placeholder="ArmettStore"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#403652] mb-1">
                    Nomor WhatsApp Admin
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.whatsappNumber}
                    onChange={(e) =>
                      setSettingsForm((prev) => ({ ...prev, whatsappNumber: e.target.value }))
                    }
                    placeholder="62895406016635"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#403652] mb-1">
                    Label Jam Operasional
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.operatingHours}
                    onChange={(e) =>
                      setSettingsForm((prev) => ({ ...prev, operatingHours: e.target.value }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl bg-[#FAF9FC] border border-[#E8DFF5] p-4">
                <div>
                  <label className="block text-xs font-medium text-[#403652] mb-1">
                    Jam Buka (WIB, 0–23)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={settingsForm.openHour ?? 7}
                    onChange={(e) => {
                      const nextOpen = normalizeOperatingHour(e.target.value, 7);
                      setSettingsForm((prev) => ({
                        ...prev,
                        openHour: nextOpen,
                        operatingHours: buildOperatingHoursLabel(nextOpen, prev.closeHour ?? 22),
                      }));
                    }}
                    className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#403652] mb-1">
                    Jam Akhir Aktif (WIB, inklusif 0–23)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={settingsForm.closeHour ?? 22}
                    onChange={(e) => {
                      const nextClose = normalizeOperatingHour(e.target.value, 22);
                      setSettingsForm((prev) => ({
                        ...prev,
                        closeHour: nextClose,
                        operatingHours: buildOperatingHoursLabel(prev.openHour ?? 7, nextClose),
                      }));
                    }}
                    className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                  />
                </div>
                <p className="sm:col-span-2 text-[11px] text-[#625874]">
                  Default <strong>7</strong> s/d <strong>22</strong> berarti jam{' '}
                  <strong>07.00–22.59 WIB</strong> diproses hari ini,{' '}
                  <strong>23.00–23.59 WIB</strong> dikirim besok mulai jam 07.00 WIB, dan{' '}
                  <strong>00.00–06.59 WIB</strong> diproses hari ini mulai jam 07.00 WIB.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#403652] mb-1">
                  Link Grup WhatsApp Komunitas
                </label>
                <input
                  type="url"
                  required
                  value={settingsForm.whatsappGroupUrl}
                  onChange={(e) =>
                    setSettingsForm((prev) => ({ ...prev, whatsappGroupUrl: e.target.value }))
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#403652] mb-1">
                  Harga Custom per 1 Robux (Rp)
                </label>
                <input
                  type="number"
                  required
                  min={10}
                  max={10000}
                  value={priceRateInput}
                  onChange={(e) => setPriceRateInput(e.target.value)}
                  className="w-full sm:w-48 px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                />
                <p className="text-[11px] text-[#877D99] mt-1">
                  Default Rp150/Robux (10R = Rp1.500, 100R = Rp15.000, 2000R = Rp300.000). Mengubah
                  nilai ini lalu klik Simpan Pengaturan akan otomatis menyinkronkan semua paket
                  standar.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#403652] mb-1">
                  Banner Pengumuman Singkat (opsional)
                </label>
                <input
                  type="text"
                  value={settingsForm.storeAnnouncement}
                  onChange={(e) =>
                    setSettingsForm((prev) => ({ ...prev, storeAnnouncement: e.target.value }))
                  }
                  maxLength={300}
                  placeholder="Contoh: Proses cepat pukul 09.00 – 22.00 WIB"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#403652] mb-1">
                  Informasi Midman Fee (satu baris per tarif)
                </label>
                <textarea
                  rows={5}
                  value={settingsForm.midmanFeeInfo}
                  onChange={(e) =>
                    setSettingsForm((prev) => ({ ...prev, midmanFeeInfo: e.target.value }))
                  }
                  maxLength={600}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                />
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="px-6 py-2.5 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </button>
            </form>
          )}
        </div>
      </main>

      {/* Edit Order Modal */}
      {editingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#221B30]/40 p-4">
          <div className="w-full max-w-md bg-white border border-[#E8DFF5] rounded-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E8DFF5]">
              <h3 className="font-display text-lg font-bold text-[#221B30]">
                Kelola {editingOrder.orderId}
              </h3>
              <button
                type="button"
                onClick={() => setEditingOrder(null)}
                className="text-[#625874] hover:text-[#221B30] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveOrderUpdate(e)} className="p-6 space-y-4">
              <div className="text-sm space-y-1 pb-3 border-b border-[#E8DFF5]">
                <p>
                  <span className="text-[#625874]">Username:</span>{' '}
                  <span className="font-semibold">{editingOrder.robloxUsername}</span>
                </p>
                <p>
                  <span className="text-[#625874]">Pesanan:</span>{' '}
                  <span className="font-semibold tabular-nums">
                    {editingOrder.robux} Robux ({formatIDR(editingOrder.price)})
                  </span>
                </p>
                <p>
                  <span className="text-[#625874]">WhatsApp Pembeli:</span>{' '}
                  <span className="font-mono text-xs">
                    {privatePhones[editingOrder.id] || editingOrder.maskedWhatsapp}
                  </span>
                </p>
              </div>

              {(editingOrder.status === 'Paid' || editingOrder.status === 'Processing') && (
                <div className="flex items-start gap-2 rounded-xl bg-[#FEF3C7] border border-[#FDE68A] p-3 text-xs text-[#92400E]">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    Cocokkan <strong>Order ID</strong> ({editingOrder.orderId}) dan pastikan status
                    di sistem adalah <strong>Paid</strong> sebelum mengirim Robux.{' '}
                    <strong>Jangan percaya screenshot saja.</strong>
                  </p>
                </div>
              )}

              {editingOrder.needsReview && (
                <div className="rounded-xl bg-[#FEE2E2] border border-[#FECACA] p-3.5 text-xs text-[#991B1B] space-y-2.5">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Perlu Review Manual (Settlement Setelah Cancelled)</p>
                      <p className="mt-0.5 leading-relaxed">
                        {editingOrder.reviewReason ||
                          'Pembayaran QRIS masuk setelah pesanan dibatalkan. Verifikasi mutasi Midtrans lalu kirim Robux manual atau proses refund.'}
                      </p>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 font-medium text-[#7F1D1D] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resolveReview}
                      onChange={(e) => setResolveReview(e.target.checked)}
                      className="accent-[#991B1B]"
                    />
                    <span>Tandai review selesai (hapus label Perlu Review)</span>
                  </label>
                </div>
              )}

              {orderEditError && (
                <div className="rounded-xl bg-[#FEE2E2] border border-[#FECACA] p-3.5 text-xs text-[#991B1B] space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">{orderEditError}</p>
                  </div>
                  <button
                    type="button"
                    disabled={savingOrder}
                    onClick={(ev) => void handleSaveOrderUpdate(ev, true)}
                    className="underline font-semibold text-[#7F1D1D] hover:text-[#450A0A] cursor-pointer"
                  >
                    Tetap ubah ke Completed tanpa kirim WA
                  </button>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#403652] mb-1">
                  Status Pesanan
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => {
                    setEditStatus(e.target.value as OrderStatus);
                    setOrderEditError(null);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                >
                  {(ALLOWED_ADMIN_ORDER_TRANSITIONS[editingOrder.status] || [editingOrder.status]).map(
                    (st) => (
                      <option key={st} value={st}>
                        {st} — {getStatusLabel(st)}
                      </option>
                    )
                  )}
                </select>
                {editingOrder.status === 'Pending' && (
                  <p className="text-[11px] text-[#92400E] mt-1">
                    Pastikan pembayaran sudah benar-benar masuk dan Order ID cocok sebelum mengubah
                    status ke Paid, Processing, atau Completed.
                  </p>
                )}
                {editStatus === 'Completed' && (
                  <p className="text-[11px] text-[#625874] mt-1">
                    Saat disimpan sebagai Completed, pesan selesai akan otomatis dibuka ke WhatsApp
                    pembeli.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#403652] mb-1">
                  Catatan Admin (tampil ke pelanggan)
                </label>
                <textarea
                  rows={3}
                  value={editAdminNote}
                  onChange={(e) => setEditAdminNote(e.target.value)}
                  maxLength={300}
                  placeholder="Contoh: Pembayaran sudah diterima, sedang dikirim."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingOrder(null)}
                  className="px-4 py-2 rounded-xl border border-[#E8DFF5] text-sm text-[#403652] hover:bg-[#FAF9FC] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingOrder}
                  className="px-5 py-2 rounded-xl bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] disabled:opacity-60 cursor-pointer"
                >
                  {savingOrder ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Product Modal */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#221B30]/40 p-4">
          <div className="w-full max-w-md bg-white border border-[#E8DFF5] rounded-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E8DFF5]">
              <h3 className="font-display text-lg font-bold text-[#221B30]">
                {editingProduct ? 'Edit Paket Robux' : 'Tambah Paket Robux'}
              </h3>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="text-[#625874] hover:text-[#221B30] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveProduct} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#403652] mb-1">Nama Paket</label>
                <input
                  type="text"
                  required
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  placeholder="Contoh: 100 Robux"
                  maxLength={80}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#403652] mb-1">
                    Jumlah Robux
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={prodRobux}
                    onChange={(e) => setProdRobux(e.target.value)}
                    placeholder="100"
                    className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#403652] mb-1">
                    Harga (Rp)
                  </label>
                  <input
                    type="number"
                    required
                    min={1000}
                    value={prodPrice}
                    onChange={(e) => setProdPrice(e.target.value)}
                    placeholder="14500"
                    className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#403652] mb-1">Deskripsi</label>
                <input
                  type="text"
                  value={prodDesc}
                  onChange={(e) => setProdDesc(e.target.value)}
                  maxLength={200}
                  placeholder="Proses via Username..."
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm"
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div className="w-28">
                  <label className="block text-xs font-medium text-[#403652] mb-1">Urutan</label>
                  <input
                    type="number"
                    min={0}
                    value={prodSort}
                    onChange={(e) => setProdSort(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono"
                  />
                </div>
                <label className="flex items-center gap-2 text-sm text-[#403652] mt-5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prodActive}
                    onChange={(e) => setProdActive(e.target.checked)}
                    className="accent-[#7C5CBF]"
                  />
                  Tampilkan di toko
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E8DFF5] text-sm text-[#403652] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingProduct}
                  className="px-5 py-2 rounded-xl bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] disabled:opacity-60 cursor-pointer"
                >
                  {savingProduct ? 'Menyimpan...' : 'Simpan Paket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
