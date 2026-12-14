import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  label?: string;
  variant?: 'primary' | 'subtle';
}

export function PWAInstallButton({
  label = 'Install Aplikasi',
  variant = 'subtle',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const buttonClasses =
    variant === 'primary'
      ? 'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#7C5CBF] text-white text-xs font-semibold hover:bg-[#6A4BAE] transition-colors whitespace-nowrap cursor-pointer'
      : 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-white text-[#403652] text-xs font-medium hover:bg-[#F3EFFA] transition-colors whitespace-nowrap cursor-pointer';

  if (isInstallable) {
    return (
      <button type="button" onClick={install} className={buttonClasses}>
        <Download className="w-3.5 h-3.5" />
        {label}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={buttonClasses}
        >
          <Smartphone className="w-3.5 h-3.5" />
          Install di iPhone
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#221B30]/40 p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="w-full max-w-sm rounded-2xl bg-white border border-[#E8DFF5] p-6">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-display text-base font-bold text-[#221B30]">
                  Install IrmaStore di iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Tutup panduan"
                  className="text-[#625874] hover:text-[#221B30] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-sm text-[#625874] space-y-2 leading-relaxed list-decimal list-inside">
                <li>
                  Ketuk ikon <strong className="text-[#221B30]">Bagikan (Share)</strong> di bagian
                  bawah Safari.
                </li>
                <li>
                  Gulir ke bawah lalu pilih{' '}
                  <strong className="text-[#221B30]">Tambahkan ke Layar Utama</strong>.
                </li>
                <li>
                  Ketuk <strong className="text-[#221B30]">Tambah</strong> agar IrmaStore muncul
                  seperti aplikasi.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full py-2.5 rounded-xl bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] transition-colors cursor-pointer"
              >
                Mengerti
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
