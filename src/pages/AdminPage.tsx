import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bell,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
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
} from 'lucide-react';
import {
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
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
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  requestNotificationPermission,
  showBrowserNotification,
  supportsBrowserNotifications,
} from '../lib/firebase';
import { PWAInstallButton } from '../components/PWAInstallButton';
import {
  AnnouncementRecord,
  DEFAULT_STORE_SETTINGS,
  INITIAL_ROBUX_PRODUCTS,
  NotificationRecord,
  OrderPrivateRecord,
  OrderRecord,
  OrderStatus,
  Product,
  PromoRecord,
  StoreSettings,
} from '../types/store';
import {
  buildAdminFollowUpUrl,
  formatIDR,
  formatTimestamp,
  getStatusLabel,
  getStatusStyle,
} from '../utils/format';

type AdminTab = 'dashboard' | 'orders' | 'products' | 'promos' | 'notifications' | 'settings';

const BOOTSTRAPPED_ADMIN_EMAILS = ['faizinu61@gmail.com', 'rtxalham@gmail.com'];

export function AdminPage() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdminVerified, setIsAdminVerified] = useState(false);
  const [checkingRole, setCheckingRole] = useState(false);

  // Login form state
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [toast, setToast] = useState<string | null>(null);

  // Firestore data state
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [privatePhones, setPrivatePhones] = useState<Record<string, string>>({});
  const [products, setProducts] = useState<Product[]>([]);
  const [promos, setPromos] = useState<PromoRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);

  // Order filters & editing modal
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<'ALL' | OrderStatus>('ALL');
  const [editingOrder, setEditingOrder] = useState<OrderRecord | null>(null);
  const [editStatus, setEditStatus] = useState<OrderStatus>('Pending');
  const [editAdminNote, setEditAdminNote] = useState('');
  const [savingOrder, setSavingOrder] = useState(false);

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

  // Promo form
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoType, setPromoType] = useState<'percent' | 'fixed'>('percent');
  const [promoValue, setPromoValue] = useState('10');
  const [promoMinOrder, setPromoMinOrder] = useState('15000');
  const [promoMaxDiscount, setPromoMaxDiscount] = useState('20000');
  const [savingPromo, setSavingPromo] = useState(false);

  // Announcement form
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [savingAnn, setSavingAnn] = useState(false);

  // Settings form
  const [settingsForm, setSettingsForm] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);

  // Browser notification state
  const [notifPerm, setNotifPerm] = useState<string>(
    supportsBrowserNotifications() ? Notification.permission : 'unsupported'
  );
  const initialOrdersLoadedRef = useRef(false);

  const notifyToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  // Auth listener & server-verified admin role check
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);

      if (!currentUser) {
        setIsAdminVerified(false);
        setCheckingRole(false);
        return;
      }

      setCheckingRole(true);
      try {
        const adminDocRef = doc(db, 'admins', currentUser.uid);
        const adminSnap = await getDoc(adminDocRef);

        if (adminSnap.exists() && String(adminSnap.data()?.role || '').toLowerCase() === 'admin') {
          setIsAdminVerified(true);
        } else if (
          currentUser.emailVerified &&
          currentUser.email &&
          BOOTSTRAPPED_ADMIN_EMAILS.includes(currentUser.email.toLowerCase())
        ) {
          await setDoc(adminDocRef, {
            email: currentUser.email,
            name: currentUser.displayName || 'Admin IrmaStore',
            role: 'admin',
            createdAt: serverTimestamp(),
          });
          setIsAdminVerified(true);
        } else {
          setIsAdminVerified(false);
        }
      } catch {
        setIsAdminVerified(false);
      } finally {
        setCheckingRole(false);
      }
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
        if (initialOrdersLoadedRef.current) {
          const added = snap.docChanges().filter((c) => c.type === 'added');
          if (added.length > 0) {
            const first = added[0].doc.data() as OrderRecord;
            void showBrowserNotification(
              'Pesanan Baru IrmaStore',
              `${first.robloxUsername} memesan ${first.robux} Robux (${formatIDR(first.price)})`,
              { url: '/admin', playSound: true }
            );
            notifyToast(`Pesanan baru masuk: ${first.orderId}`);
          }
        }
        initialOrdersLoadedRef.current = true;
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

    const privateQuery = query(collection(db, 'orderPrivate'), limit(100));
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

    const promosQuery = query(collection(db, 'promos'), limit(50));
    const unsubPromos = onSnapshot(
      promosQuery,
      (snap) => {
        setPromos(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PromoRecord));
      },
      () => {}
    );

    const notifQuery = query(
      collection(db, 'notifications'),
      where('audience', '==', 'admin'),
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
        }
      },
      () => {}
    );

    return () => {
      unsubOrders();
      unsubPrivate();
      unsubProducts();
      unsubPromos();
      unsubNotifs();
      unsubAnn();
      unsubSettings();
    };
  }, [authReady, user, isAdminVerified]);

  const stats = useMemo(() => {
    return {
      total: orders.length,
      pending: orders.filter((o) => o.status === 'Pending').length,
      processing: orders.filter((o) => o.status === 'Processing').length,
      completed: orders.filter((o) => o.status === 'Completed').length,
      cancelled: orders.filter((o) => o.status === 'Cancelled').length,
    };
  }, [orders]);

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      const matchStatus = orderStatusFilter === 'ALL' || o.status === orderStatusFilter;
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

  const handleGoogleLogin = async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user')) {
        setAuthError('Jendela login ditutup sebelum selesai.');
      } else {
        setAuthError('Gagal masuk dengan Google. Pastikan akun sudah diizinkan.');
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);
    setAuthLoading(true);
    try {
      await signInWithEmailAndPassword(auth, emailInput.trim(), passwordInput);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: string }).code)
          : '';
      const msg = err instanceof Error ? err.message : '';
      if (code === 'auth/operation-not-allowed' || msg.includes('operation-not-allowed')) {
        setAuthError(
          'Provider Email/Password belum diaktifkan di Firebase Console (Authentication → Sign-in method).'
        );
      } else if (code === 'auth/user-not-found' || code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
        setAuthError(
          'Email atau password tidak cocok dengan akun di Firebase Authentication → Users. Pastikan email sudah ditambahkan di sana dan password-nya benar (minimal 6 karakter).'
        );
      } else if (code === 'auth/invalid-email') {
        setAuthError('Format email tidak valid. Pastikan tidak ada spasi atau salah ketik.');
      } else if (code === 'auth/invalid-api-key') {
        setAuthError('Konfigurasi VITE_FIREBASE_API_KEY belum terpasang atau tidak valid.');
      } else if (code === 'auth/unauthorized-domain') {
        setAuthError('Domain ini belum terdaftar di Firebase Console → Authentication → Settings → Authorized domains.');
      } else {
        setAuthError(`Gagal masuk (${code || 'error'}). Periksa kembali email, password, dan koneksi internet.`);
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleResetPassword = async () => {
    const email = emailInput.trim();
    if (!email) {
      setAuthError('Masukkan email admin terlebih dahulu untuk mengirim link reset password.');
      return;
    }
    setAuthError(null);
    setAuthNotice(null);
    try {
      await sendPasswordResetEmail(auth, email);
      setAuthNotice(`Link reset password dikirim ke ${email}. Cek kotak masuk atau folder spam.`);
    } catch {
      setAuthError('Gagal mengirim reset password. Pastikan email tersebut terdaftar di Authentication → Users.');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setIsAdminVerified(false);
    initialOrdersLoadedRef.current = false;
  };

  const openEditOrder = (order: OrderRecord) => {
    setEditingOrder(order);
    setEditStatus(order.status);
    setEditAdminNote(order.adminNote || '');
  };

  const handleSaveOrderUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder) return;
    setSavingOrder(true);
    try {
      const batch = writeBatch(db);
      const orderRef = doc(db, 'orders', editingOrder.id);
      batch.update(orderRef, {
        status: editStatus,
        adminNote: editAdminNote.trim().slice(0, 300),
        updatedAt: serverTimestamp(),
      });

      const notifType =
        editStatus === 'Processing'
          ? 'processing'
          : editStatus === 'Completed'
            ? 'completed'
            : editStatus === 'Cancelled'
              ? 'cancelled'
              : 'new_order';

      if (editStatus !== editingOrder.status) {
        const orderNotifRef = doc(collection(db, 'notifications'));
        batch.set(orderNotifRef, {
          audience: 'order',
          orderId: editingOrder.orderId,
          title: `Status Diperbarui: ${getStatusLabel(editStatus)}`,
          message:
            editAdminNote.trim() ||
            `Pesanan ${editingOrder.orderId} untuk ${editingOrder.robloxUsername} kini berstatus ${getStatusLabel(editStatus)}.`,
          type: notifType,
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setEditingOrder(null);
      notifyToast(`Pesanan ${editingOrder.orderId} berhasil diperbarui.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${editingOrder.id}`);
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
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan paket.';
      notifyToast(`Gagal mengisi pricelist: ${msg}`);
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
      handleFirestoreError(err, OperationType.WRITE, 'products');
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
      handleFirestoreError(err, OperationType.UPDATE, `products/${p.id}`);
    }
  };

  const handleDeleteProduct = async (p: Product) => {
    try {
      await deleteDoc(doc(db, 'products', p.id));
      notifyToast(`${p.name} dihapus.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `products/${p.id}`);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = promoCodeInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const value = Math.floor(Number(promoValue) || 0);
    const minOrder = Math.max(0, Math.floor(Number(promoMinOrder) || 0));
    const maxDiscount =
      promoType === 'percent' ? Math.max(0, Math.floor(Number(promoMaxDiscount) || 0)) : 0;

    if (code.length < 3 || value < 1 || (promoType === 'percent' && value > 100)) {
      notifyToast('Kode promo minimal 3 karakter dan nilai diskon harus valid.');
      return;
    }

    setSavingPromo(true);
    try {
      await setDoc(doc(db, 'promos', code), {
        code,
        discountType: promoType,
        discountValue: value,
        minOrder,
        maxDiscount,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setPromoCodeInput('');
      notifyToast(`Kode promo ${code} berhasil disimpan.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `promos/${code}`);
    } finally {
      setSavingPromo(false);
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
      handleFirestoreError(err, OperationType.UPDATE, `promos/${p.id}`);
    }
  };

  const handleDeletePromo = async (p: PromoRecord) => {
    try {
      await deleteDoc(doc(db, 'promos', p.id));
      notifyToast(`Promo ${p.code} dihapus.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `promos/${p.id}`);
    }
  };

  const handleMarkNotifRead = async (n: NotificationRecord) => {
    try {
      await updateDoc(doc(db, 'notifications', n.id), { isRead: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${n.id}`);
    }
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annMessage.trim()) return;
    setSavingAnn(true);
    try {
      await addDoc(collection(db, 'announcements'), {
        title: annTitle.trim().slice(0, 100),
        message: annMessage.trim().slice(0, 400),
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setAnnTitle('');
      setAnnMessage('');
      notifyToast('Pengumuman berhasil dikirim ke website pelanggan.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'announcements');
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
      handleFirestoreError(err, OperationType.UPDATE, `announcements/${a.id}`);
    }
  };

  const handleDeleteAnnouncement = async (a: AnnouncementRecord) => {
    try {
      await deleteDoc(doc(db, 'announcements', a.id));
      notifyToast('Pengumuman dihapus.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `announcements/${a.id}`);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const rateNum = Math.max(10, Math.min(10000, Math.round(Number(settingsForm.pricePerRobux) || 150)));
      await setDoc(doc(db, 'settings', 'store'), {
        storeName: settingsForm.storeName.trim() || 'IrmaStore',
        whatsappNumber: settingsForm.whatsappNumber.replace(/\D/g, '') || '6289601774230',
        whatsappGroupUrl: settingsForm.whatsappGroupUrl.trim(),
        isOpen: settingsForm.isOpen,
        storeAnnouncement: settingsForm.storeAnnouncement.trim().slice(0, 300),
        midmanFeeInfo: settingsForm.midmanFeeInfo.trim().slice(0, 600),
        operatingHours: settingsForm.operatingHours.trim().slice(0, 100),
        pricePerRobux: rateNum,
        updatedAt: serverTimestamp(),
      });
      notifyToast('Pengaturan toko berhasil disimpan secara real-time.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/store');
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
              IrmaStore
            </Link>
            <h1 className="font-display text-2xl font-bold text-[#221B30] mt-3">
              Admin Dashboard
            </h1>
            <p className="text-sm text-[#625874] mt-1.5">
              Masuk dengan akun admin terverifikasi untuk mengelola harga, pesanan, dan toko.
            </p>
          </div>

          {user && !isAdminVerified && (
            <div className="mb-5 rounded-xl bg-[#FEE2E2] p-4 text-xs text-[#991B1B] space-y-2">
              <p className="font-semibold">Akses ditolak untuk akun ini</p>
              <p>
                Akun <span className="font-mono">{user.email}</span> belum terdaftar sebagai admin
                di koleksi <span className="font-mono">admins</span>.
              </p>
              <button
                type="button"
                onClick={handleSignOut}
                className="underline font-medium cursor-pointer"
              >
                Keluar dan ganti akun
              </button>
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

          <div className="relative my-6 text-center">
            <div className="border-t border-[#E8DFF5]" />
            <span className="relative -top-2.5 bg-white px-3 text-xs text-[#877D99]">
              atau email & password
            </span>
          </div>

          <form onSubmit={handleEmailLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#403652] mb-1">Email Admin</label>
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="admin@email.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm text-[#221B30] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-[#403652]">Password</label>
                <button
                  type="button"
                  onClick={handleResetPassword}
                  className="text-[11px] font-medium text-[#7C5CBF] hover:underline cursor-pointer"
                >
                  Lupa password?
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 pr-10 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm text-[#221B30] focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30 focus:border-[#7C5CBF]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#877D99] hover:text-[#221B30] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            {authNotice && (
              <div className="rounded-xl bg-[#DCFCE7] p-3 text-xs text-[#166534]">
                {authNotice}
              </div>
            )}
            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-2.5 px-4 rounded-xl border border-[#E8DFF5] text-[#221B30] text-sm font-medium hover:bg-[#F3EFFA] disabled:opacity-60 transition-colors cursor-pointer"
            >
              Masuk dengan Email
            </button>
          </form>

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
    { id: 'orders', label: 'Pesanan', icon: ShoppingBag, badge: stats.pending || undefined },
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
        <div className="fixed bottom-5 right-5 z-50 bg-[#221B30] text-white text-sm px-4 py-3 rounded-xl flex items-center gap-2 shadow-lg">
          <CheckCircle2 className="w-4 h-4 text-[#B296E0]" />
          <span>{toast}</span>
        </div>
      )}

      {/* Sidebar */}
      <aside className="lg:w-64 lg:min-h-screen bg-white border-b lg:border-b-0 lg:border-r border-[#E8DFF5] flex flex-col shrink-0">
        <div className="px-6 py-5 border-b border-[#E8DFF5] flex items-center justify-between lg:block">
          <div>
            <Link to="/" className="font-display text-lg font-bold text-[#221B30]">
              IrmaStore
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
                    ? 'Kode Promo'
                    : activeTab === 'notifications'
                      ? 'Notifikasi & Pengumuman'
                      : 'Pengaturan Toko'}
          </h1>
          <span className="text-xs font-medium text-[#625874] whitespace-nowrap">
            Status Toko: {settings.isOpen ? 'Buka' : 'Tutup'}
          </span>
        </header>

        <div className="p-6 max-w-6xl space-y-6">
          {/* TAB 1: DASHBOARD */}
          {activeTab === 'dashboard' && (
            <>
              <div className="bg-white border border-[#E8DFF5] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-[#221B30]">
                    Notifikasi Order Langsung di HP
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
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <PWAInstallButton label="Install di HP" variant="subtle" />
                  {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await requestNotificationPermission();
                        setNotifPerm(res);
                        if (res === 'granted') {
                          await showBrowserNotification(
                            'Notifikasi IrmaStore Aktif',
                            'Pesanan baru akan muncul langsung di HP Anda.',
                            { url: '/admin', playSound: true }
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
                      onClick={() =>
                        void showBrowserNotification(
                          'Test Notifikasi IrmaStore',
                          'Ini contoh notifikasi pesanan baru yang akan muncul di HP Anda.',
                          { url: '/admin', playSound: true }
                        )
                      }
                      className="px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-xs font-medium text-[#543991] hover:bg-[#F3EFFA] transition-colors cursor-pointer"
                    >
                      Test Notifikasi
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                {[
                  { label: 'Total Pesanan', val: stats.total, color: 'text-[#221B30]' },
                  { label: 'Pending', val: stats.pending, color: 'text-[#92400E]' },
                  { label: 'Diproses', val: stats.processing, color: 'text-[#543991]' },
                  { label: 'Selesai', val: stats.completed, color: 'text-[#166534]' },
                  { label: 'Dibatalkan', val: stats.cancelled, color: 'text-[#991B1B]' },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-white border border-[#E8DFF5] rounded-xl p-5"
                  >
                    <p className="text-xs text-[#625874]">{kpi.label}</p>
                    <p className={`font-mono text-2xl font-semibold mt-2 tabular-nums ${kpi.color}`}>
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
                            <td className="px-6 py-3 font-mono text-xs text-[#221B30]">
                              {o.orderId}
                            </td>
                            <td className="px-6 py-3 font-medium text-[#221B30]">
                              {o.robloxUsername}
                            </td>
                            <td className="px-6 py-3 text-[#403652] tabular-nums">
                              {o.robux} Robux
                            </td>
                            <td className="px-6 py-3 text-right font-mono tabular-nums text-[#221B30]">
                              {formatIDR(o.price)}
                            </td>
                            <td className="px-6 py-3">
                              <span
                                className={`inline-block text-xs font-medium px-2 py-0.5 rounded-md ${getStatusStyle(
                                  o.status
                                )}`}
                              >
                                {o.status}
                              </span>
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
                  {(['ALL', 'Pending', 'Processing', 'Completed', 'Cancelled'] as const).map(
                    (st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setOrderStatusFilter(st)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          orderStatusFilter === st
                            ? 'bg-white text-[#221B30] shadow-xs'
                            : 'text-[#625874] hover:text-[#221B30]'
                        }`}
                      >
                        {st === 'ALL' ? 'Semua' : st}
                      </button>
                    )
                  )}
                </div>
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
                              <td className="px-5 py-3 font-mono text-xs text-[#221B30]">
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
                              <td className="px-5 py-3 text-[#403652] tabular-nums">
                                {o.robux} Robux
                              </td>
                              <td className="px-5 py-3 text-right font-mono tabular-nums text-[#221B30]">
                                {formatIDR(o.price)}
                              </td>
                              <td className="px-5 py-3">
                                <span
                                  className={`inline-block text-xs font-medium px-2 py-0.5 rounded-md ${getStatusStyle(
                                    o.status
                                  )}`}
                                >
                                  {o.status}
                                </span>
                              </td>
                              <td className="px-5 py-3 text-right whitespace-nowrap space-x-3">
                                {realPhone && (
                                  <a
                                    href={buildAdminFollowUpUrl({
                                      customerPhone: realPhone,
                                      orderId: o.orderId,
                                      username: o.robloxUsername,
                                      robux: o.robux,
                                      price: o.price,
                                      status: o.status,
                                    })}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-xs font-medium text-[#166534] hover:underline"
                                  >
                                    WA
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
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
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={handleCreatePromo}
                className="lg:col-span-5 bg-white border border-[#E8DFF5] rounded-2xl p-6 space-y-4 h-fit"
              >
                <h2 className="font-display text-base font-semibold text-[#221B30]">
                  Buat Kode Promo Baru
                </h2>

                <div>
                  <label className="block text-xs font-medium text-[#403652] mb-1">
                    Kode Promo (huruf kapital)
                  </label>
                  <input
                    type="text"
                    required
                    value={promoCodeInput}
                    onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                    placeholder="Contoh: IRMA10 atau HEMAT5K"
                    maxLength={24}
                    className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono uppercase"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#403652] mb-1">
                      Tipe Diskon
                    </label>
                    <select
                      value={promoType}
                      onChange={(e) => setPromoType(e.target.value as 'percent' | 'fixed')}
                      className="w-full px-3 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm"
                    >
                      <option value="percent">Persen (%)</option>
                      <option value="fixed">Nominal (Rp)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#403652] mb-1">
                      {promoType === 'percent' ? 'Diskon (%)' : 'Potongan (Rp)'}
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      max={promoType === 'percent' ? 100 : 10000000}
                      value={promoValue}
                      onChange={(e) => setPromoValue(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#403652] mb-1">
                      Minimal Order (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={promoMinOrder}
                      onChange={(e) => setPromoMinOrder(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono"
                    />
                  </div>
                  {promoType === 'percent' && (
                    <div>
                      <label className="block text-xs font-medium text-[#403652] mb-1">
                        Maks. Diskon (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={promoMaxDiscount}
                        onChange={(e) => setPromoMaxDiscount(e.target.value)}
                        className="w-full px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono"
                      />
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={savingPromo}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {savingPromo ? 'Menyimpan...' : 'Simpan Kode Promo'}
                </button>
              </form>

              <div className="lg:col-span-7 bg-white border border-[#E8DFF5] rounded-2xl overflow-hidden h-fit">
                {promos.length === 0 ? (
                  <p className="p-10 text-center text-sm text-[#625874]">
                    Belum ada kode promo aktif. Buat kode pertama di sebelah kiri.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E8DFF5]">
                    {promos.map((p) => (
                      <div key={p.id} className="p-5 flex items-center justify-between gap-4">
                        <div>
                          <p className="font-mono text-sm font-bold text-[#221B30]">{p.code}</p>
                          <p className="text-xs text-[#625874] mt-0.5 tabular-nums">
                            {p.discountType === 'percent'
                              ? `Diskon ${p.discountValue}%${
                                  p.maxDiscount > 0 ? ` (maks. ${formatIDR(p.maxDiscount)})` : ''
                                }`
                              : `Potongan ${formatIDR(p.discountValue)}`}{' '}
                            · Min. {formatIDR(p.minOrder)}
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
                    ))}
                  </div>
                )}
              </div>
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
                    placeholder="6289601774230"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#403652] mb-1">
                    Jam Operasional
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
                  value={settingsForm.pricePerRobux ?? 150}
                  onChange={(e) =>
                    setSettingsForm((prev) => ({
                      ...prev,
                      pricePerRobux: Number(e.target.value) || 150,
                    }))
                  }
                  className="w-full sm:w-48 px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                />
                <p className="text-[11px] text-[#877D99] mt-1">
                  Default Rp150/Robux (10R = Rp1.500, 100R = Rp15.000, 2000R = Rp300.000).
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
            <form onSubmit={handleSaveOrderUpdate} className="p-6 space-y-4">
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
                  <span className="text-[#625874]">WhatsApp:</span>{' '}
                  <span className="font-mono text-xs">
                    {privatePhones[editingOrder.id] || editingOrder.maskedWhatsapp}
                  </span>
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#403652] mb-1">
                  Status Pesanan
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as OrderStatus)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8DFF5] bg-[#FAF9FC] text-sm focus:outline-none focus:ring-2 focus:ring-[#7C5CBF]/30"
                >
                  <option value="Pending">Pending</option>
                  <option value="Processing">Processing</option>
                  <option value="Completed">Completed</option>
                  <option value="Cancelled">Cancelled</option>
                </select>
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
