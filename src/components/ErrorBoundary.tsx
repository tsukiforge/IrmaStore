import React from 'react';
import { RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    let message = 'Terjadi kendala saat memuat data toko.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed.error) {
        message = parsed.error.includes('insufficient permissions')
          ? 'Akses data dibatasi oleh aturan keamanan Firestore. Silakan masuk sebagai admin atau muat ulang halaman.'
          : parsed.error;
      }
    } catch {
      message = error.message || message;
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error): void {
    console.error('ArmettStore ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAF9FC] flex items-center justify-center px-6">
          <div className="max-w-md w-full bg-white border border-[#E8DFF5] rounded-2xl p-8 text-center">
            <h1 className="font-display text-2xl font-bold text-[#221B30] mb-3">
              Halaman Perlu Dimuat Ulang
            </h1>
            <p className="text-sm text-[#625874] leading-relaxed mb-6">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Muat Ulang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
