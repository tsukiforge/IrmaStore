import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { LanguageProvider } from './i18n/LanguageContext';
import { testConnection } from './lib/firebase';
import { StorefrontPage } from './pages/StorefrontPage';

const OrderPage = lazy(() =>
  import('./pages/OrderPage').then((m) => ({ default: m.OrderPage }))
);
const OrderStatusPage = lazy(() =>
  import('./pages/OrderStatusPage').then((m) => ({ default: m.OrderStatusPage }))
);
const AdminPage = lazy(() =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage }))
);

function RouteLoadingFallback() {
  return (
    <div className="min-h-screen bg-[#FAF9FC] flex items-center justify-center px-5 text-sm text-[#625874]">
      Memuat halaman...
    </div>
  );
}

function AdminLoadingFallback() {
  return (
    <div className="min-h-screen bg-[#FAF9FC] flex items-center justify-center px-5 text-sm text-[#625874]">
      Memuat panel admin...
    </div>
  );
}

export default function App() {
  useEffect(() => {
    testConnection();
  }, []);

  return (
    <ErrorBoundary>
      <LanguageProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<StorefrontPage />} />
            <Route
              path="/order/custom"
              element={
                <Suspense fallback={<RouteLoadingFallback />}>
                  <OrderPage />
                </Suspense>
              }
            />
            <Route
              path="/order/:productId"
              element={
                <Suspense fallback={<RouteLoadingFallback />}>
                  <OrderPage />
                </Suspense>
              }
            />
            <Route
              path="/pesanan"
              element={
                <Suspense fallback={<RouteLoadingFallback />}>
                  <OrderStatusPage />
                </Suspense>
              }
            />
            <Route
              path="/pesanan/:orderId"
              element={
                <Suspense fallback={<RouteLoadingFallback />}>
                  <OrderStatusPage />
                </Suspense>
              }
            />
            <Route
              path="/admin"
              element={
                <Suspense fallback={<AdminLoadingFallback />}>
                  <AdminPage />
                </Suspense>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <OfflineIndicator />
          <Analytics />
        </BrowserRouter>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
