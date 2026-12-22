import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, User } from 'firebase/auth';
import { doc, getDoc, getDocFromServer, initializeFirestore } from 'firebase/firestore';

interface LocalFirebaseConfig {
  projectId?: string;
  appId?: string;
  apiKey?: string;
  authDomain?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
}

// Optional load so builds on Vercel/GitHub succeed even when firebase-applet-config.json is gitignored
const localConfigModules = import.meta.glob<{ default: LocalFirebaseConfig }>(
  '../../firebase-applet-config.json',
  { eager: true }
);
const localConfig: LocalFirebaseConfig =
  Object.values(localConfigModules)[0]?.default ?? {};

// Production auth must stay on the custom site domain. Vercel's /__/auth proxy
// forwards the Firebase helper requests transparently to the Firebase project.
const authDomain = import.meta.env.PROD
  ? 'armetstoreeee.my.id'
  : import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'server-ba906.firebaseapp.com';

const firebaseConfig = {
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || localConfig.projectId || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || localConfig.appId || '',
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || localConfig.apiKey || '',
  authDomain,
  firestoreDatabaseId:
    import.meta.env.VITE_FIREBASE_DATABASE_ID || localConfig.firestoreDatabaseId || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || localConfig.storageBucket || '',
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || localConfig.messagingSenderId || '',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || localConfig.measurementId || '',
};

const app = initializeApp(firebaseConfig);

// Explicitly bind to the provisioned Firestore database ID and force long-polling in browsers
// so proxied/iframe networks that buffer streaming WebChannel responses don't time out after 10s.
const firestoreSettings = typeof window !== 'undefined' ? { experimentalForceLongPolling: true } : {};
export const db = firebaseConfig.firestoreDatabaseId
  ? initializeFirestore(app, firestoreSettings, firebaseConfig.firestoreDatabaseId)
  : initializeFirestore(app, firestoreSettings);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export { app, firebaseConfig };

export const BOOTSTRAPPED_ADMIN_EMAILS = ['faizinu61@gmail.com', 'rtxalham@gmail.com'];

export async function checkIsUserAdmin(currentUser: User | null): Promise<boolean> {
  if (!currentUser) return false;
  if (
    currentUser.emailVerified &&
    currentUser.email &&
    BOOTSTRAPPED_ADMIN_EMAILS.includes(currentUser.email.toLowerCase())
  ) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', currentUser.uid));
    if (!snap.exists()) return false;
    return String(snap.data()?.role || '').toLowerCase() === 'admin';
  } catch {
    return false;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  if (!firebaseConfig.projectId || !firebaseConfig.appId || !firebaseConfig.apiKey) {
    console.error('Please check your Firebase configuration.');
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn(
        'Firestore is temporarily unreachable (offline/timeout). Retrying automatically when connection stabilizes.'
      );
    }
  }
}

export function supportsBrowserNotifications(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!supportsBrowserNotifications()) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  if (Notification.permission === 'denied') {
    return 'denied';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

let sharedAudioCtx: AudioContext | null = null;

export function playOrderAlertSound(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    const now = sharedAudioCtx.currentTime;
    const notes = [660, 880, 1046];
    notes.forEach((freq, idx) => {
      if (!sharedAudioCtx) return;
      const osc = sharedAudioCtx.createOscillator();
      const gain = sharedAudioCtx.createGain();
      const start = now + idx * 0.11;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.09, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain);
      gain.connect(sharedAudioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.23);
    });
  } catch {
    // Ignore audio context autoplay restrictions until user interacts
  }
}

async function getActiveServiceWorkerRegistration(
  timeoutMs = 1200
): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
    const reg = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    return reg;
  } catch {
    return null;
  }
}

export async function showBrowserNotification(
  title: string,
  body: string,
  options?: {
    url?: string;
    tag?: string;
    playSound?: boolean;
    requireInteraction?: boolean;
  }
): Promise<boolean> {
  if (options?.playSound) {
    playOrderAlertSound();
  }
  if (!supportsBrowserNotifications() || Notification.permission !== 'granted') {
    return false;
  }

  const targetUrl = options?.url || '/';
  const notifOptions: NotificationOptions & { vibrate?: number[]; data?: { url: string } } = {
    body,
    lang: 'id',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: options?.tag || `armetstore-${Date.now()}`,
    renotify: true,
    requireInteraction: Boolean(options?.requireInteraction),
    vibrate: [200, 90, 200],
    data: { url: targetUrl },
  } as NotificationOptions & { vibrate?: number[]; data?: { url: string }; renotify?: boolean };

  // Prefer Service Worker notification so alerts appear reliably on mobile Android PWAs,
  // but never hang if serviceWorker.ready is unavailable.
  try {
    const reg = await getActiveServiceWorkerRegistration();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, notifOptions);
      return true;
    }
  } catch {
    // Fall back to standard Notification constructor
  }

  try {
    const notif = new Notification(title, notifOptions);
    notif.onclick = () => {
      try {
        window.focus();
        const parsed = new URL(targetUrl, window.location.origin);
        if (parsed.origin === window.location.origin && window.location.href !== parsed.href) {
          window.location.href = parsed.href;
        }
      } catch {
        // Ignore navigation errors
      }
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}
