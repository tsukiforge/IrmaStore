import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { testConnection } from './lib/firebase';
import { StorefrontPage } from './pages/StorefrontPage';
import { OrderPage } from './pages/OrderPage';
import { OrderStatusPage } from './pages/OrderStatusPage';

const AdminPage = lazy(() =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage }))
);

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
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<StorefrontPage />} />
          <Route path="/order/custom" element={<OrderPage />} />
          <Route path="/order/:productId" element={<OrderPage />} />
          <Route path="/pesanan" element={<OrderStatusPage />} />
          <Route path="/pesanan/:orderId" element={<OrderStatusPage />} />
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
    </ErrorBoundary>
  );
}
