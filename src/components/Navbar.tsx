import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, LogIn, LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import { AnnouncementRecord } from '../types/store';
import { formatTimestamp } from '../utils/format';
import { PWAInstallButton } from './PWAInstallButton';

interface NavbarProps {
  onOpenTracker: () => void;
  announcements: AnnouncementRecord[];
  unreadCount: number;
  notifPermission: string;
  onEnableNotifications: () => void;
  onMarkAllRead: () => void;
  isLoggedIn: boolean;
  isAdmin: boolean;
  authLoading: boolean;
  onLogin: () => void;
  onLogout: () => void;
}

export function Navbar({
  onOpenTracker,
  announcements,
  unreadCount,
  notifPermission,
  onEnableNotifications,
  onMarkAllRead,
  isLoggedIn,
  isAdmin,
  authLoading,
  onLogin,
  onLogout,
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    if (bellOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [bellOpen]);

  const navItems = [
    { label: 'Harga', href: '#harga' },
    { label: 'Custom', href: '#custom' },
    { label: 'Cara Order', href: '#cara-order' },
    { label: 'Komunitas', href: '#komunitas' },
    { label: 'Kontak', href: '#kontak' },
  ];

  const handleToggleBell = () => {
    const next = !bellOpen;
    setBellOpen(next);
    if (next && unreadCount > 0) {
      onMarkAllRead();
    }
  };

  return (
    <header className="sticky top-0 z-40 bg-[#FAF9FC]/90 backdrop-blur-md border-b border-[#E8DFF5]">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-2 sm:gap-8">
        {/* Zone 1: Single wordmark */}
        <a
          href="#home"
          className="font-display text-xl font-bold tracking-tight text-[#221B30] whitespace-nowrap shrink-0"
        >
          ArmettStore
        </a>

        {/* Zone 2: Clean single-line navigation links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#625874]">
          {navItems.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="hover:text-[#221B30] transition-colors whitespace-nowrap shrink-0"
            >
              {item.label}
            </a>
          ))}
        </nav>

        {/* Zone 3: Notification bell + primary action */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <div className="relative" ref={bellRef}>
            <button
              type="button"
              onClick={handleToggleBell}
              aria-label="Pemberitahuan toko"
              className="relative inline-flex items-center justify-center w-10 h-10 rounded-lg text-[#403652] hover:bg-[#F3EFFA] hover:text-[#221B30] transition-colors cursor-pointer"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#7C5CBF] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {bellOpen && (
              <div className="fixed inset-x-3 top-[68px] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 bg-white border border-[#E8DFF5] rounded-2xl shadow-lg overflow-hidden z-50">
                <div className="px-4 py-3 border-b border-[#E8DFF5] flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#221B30]">
                    Pemberitahuan Toko
                  </h3>
                  {announcements.length > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="text-xs font-medium text-[#7C5CBF] hover:underline cursor-pointer"
                    >
                      Tandai dibaca
                    </button>
                  )}
                </div>

                {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
                  <div className="px-4 py-3 bg-[#F3EFFA] border-b border-[#E8DFF5] flex items-center justify-between gap-3">
                    <p className="text-xs text-[#403652] leading-snug">
                      Aktifkan notifikasi agar info baru langsung muncul di perangkatmu.
                    </p>
                    <button
                      type="button"
                      onClick={onEnableNotifications}
                      className="px-3 py-1.5 rounded-lg bg-[#7C5CBF] text-white text-xs font-medium hover:bg-[#6A4BAE] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Aktifkan
                    </button>
                  </div>
                )}

                <div className="max-h-80 overflow-y-auto divide-y divide-[#E8DFF5]">
                  {announcements.length === 0 ? (
                    <p className="px-4 py-8 text-center text-xs text-[#625874]">
                      Belum ada pemberitahuan terbaru dari admin.
                    </p>
                  ) : (
                    announcements.map((item) => (
                      <div key={item.id} className="px-4 py-3.5 hover:bg-[#FAF9FC]">
                        <p className="text-sm font-semibold text-[#221B30]">{item.title}</p>
                        <p className="text-xs text-[#625874] mt-1 leading-relaxed">
                          {item.message}
                        </p>
                        <p className="text-[11px] text-[#877D99] mt-1.5">
                          {formatTimestamp(item.createdAt)}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="hidden lg:block">
            <PWAInstallButton label="Download App" variant="subtle" />
          </div>

          {isAdmin ? (
            <Link
              to="/admin"
              className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-lg bg-[#EDE7F8] text-[#543991] text-xs sm:text-sm font-semibold hover:bg-[#E0D4F5] transition-colors whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-4 h-4" />
              <span className="hidden sm:inline">Panel Admin</span>
              <span className="sm:hidden">Admin</span>
            </Link>
          ) : !isLoggedIn ? (
            <button
              type="button"
              disabled={authLoading}
              onClick={onLogin}
              aria-label="Masuk akun"
              title="Masuk dengan Google"
              className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg border border-[#E8DFF5] bg-white text-[#403652] text-xs sm:text-sm font-medium hover:bg-[#F3EFFA] hover:text-[#221B30] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-4 h-4 text-[#7C5CBF]" />
              <span className="hidden sm:inline">
                {authLoading ? 'Masuk...' : 'Masuk'}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={onOpenTracker}
            className="hidden sm:inline-flex items-center justify-center px-4 py-2 rounded-lg bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C5CBF]"
          >
            Cek Pesanan
          </button>

          <button
            type="button"
            aria-label={mobileOpen ? 'Tutup menu' : 'Buka menu'}
            onClick={() => setMobileOpen((prev) => !prev)}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg text-[#221B30] hover:bg-[#F3EFFA] transition-colors cursor-pointer"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile navigation menu */}
      {mobileOpen && (
        <div className="md:hidden border-t border-[#E8DFF5] bg-white px-5 py-4 space-y-1">
          {navItems.map((item) => (
            <a
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className="block py-2.5 text-sm font-medium text-[#403652] hover:text-[#7C5CBF] transition-colors"
            >
              {item.label}
            </a>
          ))}
          <div className="pt-2 space-y-2">
            {isAdmin && (
              <Link
                to="/admin"
                onClick={() => setMobileOpen(false)}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#EDE7F8] text-[#543991] text-sm font-semibold hover:bg-[#E0D4F5] transition-colors"
              >
                <ShieldCheck className="w-4 h-4" />
                Buka Panel Admin
              </Link>
            )}
            <PWAInstallButton label="Download Aplikasi" variant="subtle" className="w-full py-2.5" />
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onOpenTracker();
              }}
              className="w-full py-2.5 px-4 rounded-lg bg-[#7C5CBF] text-white text-sm font-medium hover:bg-[#6A4BAE] transition-colors cursor-pointer"
            >
              Cek Pesanan
            </button>
            {!isLoggedIn ? (
              <button
                type="button"
                disabled={authLoading}
                onClick={() => {
                  setMobileOpen(false);
                  onLogin();
                }}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-medium text-[#403652] hover:bg-[#F3EFFA] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4 text-[#7C5CBF]" />
                {authLoading ? 'Menghubungkan...' : 'Masuk'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onLogout();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-[#625874] hover:text-[#221B30] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar akun
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
