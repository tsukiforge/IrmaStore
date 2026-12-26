export type OrderStatus = 'Pending' | 'Paid' | 'Processing' | 'Completed' | 'Cancelled';

export type NotificationType =
  | 'new_order'
  | 'paid'
  | 'review_required'
  | 'processing'
  | 'completed'
  | 'cancelled'
  | 'announcement';

export interface Product {
  id: string;
  name: string;
  robux: number;
  price: number;
  description: string;
  isActive: boolean;
  sortOrder: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const FLASH_SALE_DOC_ID = 'flash-sale';

export interface PromoRecord {
  id: string;
  code: string;
  autoApply?: boolean;
  discountType: 'percent' | 'fixed';
  discountValue: number;
  minOrder: number;
  maxDiscount: number;
  targetRobux?: number[];
  startsAt?: unknown;
  endsAt?: unknown;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderRecord {
  id: string;
  orderId: string;
  productId: string;
  productName: string;
  robux: number;
  price: number;
  promoCode?: string;
  discountAmount?: number;
  robloxUsername: string;
  maskedWhatsapp: string;
  status: OrderStatus;
  adminNote: string;
  paymentMethod?: string;
  paymentGateway?: string;
  paymentTransactionId?: string;
  qrString?: string | null;
  qrImageUrl?: string | null;
  paymentExpiryAt?: string | null;
  paymentStatusRaw?: string;
  needsReview?: boolean;
  reviewReason?: string;
  paidAt?: unknown;
  publicUntil?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderPrivateRecord {
  orderId: string;
  whatsapp: string;
  createdAt?: unknown;
}

export interface NotificationRecord {
  id: string;
  audience: 'admin' | 'order';
  orderId: string;
  title: string;
  message: string;
  type: NotificationType;
  isRead: boolean;
  createdAt?: unknown;
}

export interface AnnouncementRecord {
  id: string;
  title: string;
  message: string;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoreSettings {
  storeName: string;
  whatsappNumber: string;
  whatsappGroupUrl: string;
  isOpen: boolean;
  storeAnnouncement: string;
  midmanFeeInfo: string;
  operatingHours: string;
  openHour?: number;
  closeHour?: number;
  pricePerRobux?: number;
  updatedAt?: unknown;
}

export const BRAND_NAME = 'ArmettStore';
export const DEFAULT_PRICE_PER_ROBUX = 150;

export const ALLOWED_ADMIN_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  Pending: ['Pending', 'Paid', 'Processing', 'Completed', 'Cancelled'],
  Paid: ['Paid', 'Processing', 'Completed', 'Cancelled'],
  Processing: ['Processing', 'Completed', 'Cancelled'],
  Completed: ['Completed'],
  Cancelled: ['Cancelled'],
};

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  storeName: BRAND_NAME,
  whatsappNumber: '62895406016635',
  whatsappGroupUrl: 'https://chat.whatsapp.com/DsiHHX5C8H5DJYSLkK5ppx?s=cl&p=a&iam=2',
  isOpen: true,
  storeAnnouncement: '',
  midmanFeeInfo:
    'Transaksi Rp10.000 – Rp100.000: Rp3.000\nTransaksi Rp101.000 – Rp300.000: Rp5.000\nTransaksi Rp301.000 – Rp500.000: Rp8.000\nTransaksi di atas Rp500.000: Rp12.000',
  operatingHours: '07.00 – 22.59 WIB setiap hari',
  openHour: 7,
  closeHour: 22,
  pricePerRobux: DEFAULT_PRICE_PER_ROBUX,
};

// Complete Robux via Username pricelist: 10R (Rp1.500) to 2000R (Rp300.000) @ Rp150/R
export const ROBUX_TIERS = [
  10, 20, 30, 40, 50, 60, 70, 80, 90, 100,
  150, 200, 250, 300, 350, 400, 450, 500,
  550, 600, 650, 700, 750, 800, 850, 900, 950, 1000,
  1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000,
];

export const INITIAL_ROBUX_PRODUCTS: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>[] =
  ROBUX_TIERS.map((robux, idx) => ({
    name: `${robux} Robux`,
    robux,
    price: robux * DEFAULT_PRICE_PER_ROBUX,
    description:
      robux < 100
        ? 'Paket hemat via Username. Cocok untuk item atau aksesoris ringan.'
        : robux <= 500
          ? 'Proses via Username. Pilihan populer untuk outfit dan gamepass.'
          : 'Paket besar via Username. Hemat dan langsung diproses admin.',
    isActive: true,
    sortOrder: idx + 1,
  }));

// Validation constants synchronized with firebase-blueprint.json
export const VALIDATION_LIMITS = {
  productNameMin: 2,
  productNameMax: 80,
  productDescMax: 200,
  robloxUsernameMin: 3,
  robloxUsernameMax: 20,
  robloxUsernamePattern: /^[a-zA-Z0-9_]+$/,
  whatsappMin: 8,
  whatsappMax: 20,
  whatsappPattern: /^[0-9+]+$/,
  orderIdMin: 8,
  orderIdMax: 32,
  orderIdPattern: /^[A-Z0-9-]+$/,
  promoCodeMin: 3,
  promoCodeMax: 24,
  promoCodePattern: /^[A-Z0-9_-]+$/,
  adminNoteMax: 300,
  announcementTitleMax: 100,
  announcementMsgMax: 400,
  midmanFeeMax: 600,
  operatingHoursMax: 100,
  storeAnnouncementMax: 300,
} as const;
