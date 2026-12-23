import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  label?: string;
  variant?: 'primary' | 'subtle';
  className?: string;
}

export function PWAInstallButton({
  label = 'Download Aplikasi',
  variant = 'subtle',
  className = '',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const buttonClasses =
    variant === 'primary'
      ? `inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#7C5CBF] text-white text-xs font-semibold hover:bg-[#6A4BAE] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${className}`
      : `inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E8DFF5] bg-white text-[#403652] text-xs font-medium hover:bg-[#F3EFFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${className}`;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button type="button" onClick={handleClick} className={buttonClasses}>
        {isIOS ? (
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Download className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>{isIOS ? 'Install di iPhone' : label}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#221B30]/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-[#E8DFF5] p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-base font-bold text-[#221B30]">
                {isIOS ? 'Install ArmettStore di iPhone / iPad' : 'Download Aplikasi ArmettStore'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Tutup panduan"
                className="text-[#625874] hover:text-[#221B30] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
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
                  Ketuk <strong className="text-[#221B30]">Tambah</strong> agar ArmettStore muncul
                  seperti aplikasi.
                </li>
              </ol>
            ) : (
              <div className="text-sm text-[#625874] space-y-3 leading-relaxed">
                <p>
                  Buka ArmettStore langsung di <strong className="text-[#221B30]">Chrome</strong> atau{' '}
                  <strong className="text-[#221B30]">Edge</strong> (di luar jendela preview), lalu:
                </p>
                <ol className="space-y-1.5 list-decimal list-inside">
                  <li>
                    <strong className="text-[#221B30]">HP Android:</strong> ketuk menu{' '}
                    <strong className="text-[#221B30]">⋮</strong> di pojok kanan atas → pilih{' '}
                    <strong className="text-[#221B30]">Install aplikasi</strong> /{' '}
                    <strong className="text-[#221B30]">Tambahkan ke layar utama</strong>.
                  </li>
                  <li>
                    <strong className="text-[#221B30]">Laptop / PC:</strong> klik ikon{' '}
                    <strong className="text-[#221B30]">Install</strong> di sisi kanan kolom alamat
                    browser.
                  </li>
                </ol>
                <p className="text-xs text-[#877D99]">
                  Setelah di-install, ArmettStore langsung muncul di layar utama dan bisa dibuka tanpa
                  address bar browser.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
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
