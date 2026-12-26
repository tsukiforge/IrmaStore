import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { SITE_URL } from './config/site';
import './index.css';

// Recover returning visitors whose stale ServiceWorker still serves pages on www.armetstoreeee.my.id
// (which otherwise causes cross-origin 308 CORS errors when calling /api/*).
const shouldRedirectToCanonical =
  typeof window !== 'undefined' && window.location.hostname === 'www.armetstoreeee.my.id';

if (shouldRedirectToCanonical) {
  const target = `${SITE_URL}${window.location.pathname}${window.location.search}${window.location.hash}`;
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {})
      .finally(() => {
        window.location.replace(target);
      });
  } else {
    window.location.replace(target);
  }
} else {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    const startSw = () => {
      try {
        registerSW({ immediate: false });
      } catch {
        // Ignore SW registration failures in restricted contexts
      }
    };
    if (document.readyState === 'complete') {
      startSw();
    } else {
      window.addEventListener('load', startSw, { once: true });
    }
  }

  createRoot(document.getElementById('root')!).render(<App />);
}
