import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Globe, Menu, Package, ShieldCheck, X } from 'lucide-react';
import { AnnouncementRecord, BRAND_NAME } from '../types/store';
import { formatTimestamp } from '../utils/format';
import { useLanguage } from '../i18n/LanguageContext';
import { PWAInstallButton } from './PWAInstallButton';

interface NavbarProps {
  onOpenTracker: () => void;
  announcements: AnnouncementRecord[];
  unreadCount: number;
  notifPermission: string;
  onEnableNotifications: () => void;
  onMarkAllRead: () => void;
  isAdmin: boolean;
}

export function Navbar({
  onOpenTracker,
  announcements,
  unreadCount,
  notifPermission,
  onEnableNotifications,
  onMarkAllRead,
  isAdmin,
}: NavbarProps) {
  const { lang, toggleLang } = useLanguage();
  const isEn = lang === 'en';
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
    { label: isEn ? 'Prices' : 'Harga', href: '#harga' },
    { label: 'Custom', href: '#custom' },
    { label: isEn ? 'How to Order' : 'Cara Order', href: '#cara-order' },
    { label: isEn ? 'Contact' : 'Kontak', href: '#kontak' },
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
      <div className="max-w-[1200px] mx-auto px-4 sm:px-5 lg:px-8 h-16 flex items-center justify-between gap-2 lg:gap-6">
        {/* Zone 1: Brand wordmark */}
        <a
          href="#home"
          className="font-display text-lg lg:text-xl font-bold tracking-tight text-[#221B30] whitespace-nowrap shrink-0"
        >
          {BRAND_NAME}
        </a>

        {/* Zone 2: Desktop center navigation + compact language toggle */}
        <nav
          aria-label={isEn ? 'Primary navigation' : 'Navigasi utama'}
          className="hidden md:flex items-center gap-3.5 lg:gap-6 text-[13px] lg:text-sm font-medium text-[#625874] min-w-0"
        >
          {navItems.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="hover:text-[#221B30] transition-colors whitespace-nowrap shrink-0 py-2"
            >
              {item.label}
            </a>
          ))}
          <button
            type="button"
            onClick={toggleLang}
            aria-label={isEn ? 'Ganti bahasa ke Indonesia' : 'Switch language to English'}
            title={isEn ? 'Ganti bahasa ke Indonesia' : 'Switch language to English'}
            className="inline-flex items-center justify-center gap-1 min-h-[40px] px-2 lg:px-2.5 rounded-lg border border-[#E8DFF5] bg-white text-xs font-semibold text-[#403652] hover:bg-[#F3EFFA] hover:text-[#221B30] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5 text-[#7C5CBF] shrink-0" />
            <span>{isEn ? 'ID' : 'EN'}</span>
          </button>
        </nav>

        {/* Zone 3: Right actions */}
        <div className="flex items-center gap-1 md:gap-1.5 lg:gap-2.5 shrink-0">
          {/* Notification bell (mobile & desktop) */}
          <div className="relative" ref={bellRef}>
            <button
              type="button"
              onClick={handleToggleBell}
              aria-label={isEn ? 'Store announcements' : 'Pemberitahuan toko'}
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
                    {isEn ? 'Store Announcements' : 'Pemberitahuan Toko'}
                  </h3>
                  {announcements.length > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="text-xs font-medium text-[#7C5CBF] hover:underline cursor-pointer"
                    >
                      {isEn ? 'Mark as read' : 'Tandai dibaca'}
                    </button>
                  )}
                </div>

                {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
                  <div className="px-4 py-3 bg-[#F3EFFA] border-b border-[#E8DFF5] flex items-center justify-between gap-3">
                    <p className="text-xs text-[#403652] leading-snug">
                      {isEn
                        ? 'Enable notifications so new updates appear instantly on your device.'
                        : 'Aktifkan notifikasi agar info baru langsung muncul di perangkatmu.'}
                    </p>
                    <button
                      type="button"
                      onClick={onEnableNotifications}
                      className="px-3 py-1.5 rounded-lg bg-[#7C5CBF] text-white text-xs font-medium hover:bg-[#6A4BAE] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isEn ? 'Enable' : 'Aktifkan'}
                    </button>
                  </div>
                )}

                <div className="max-h-80 overflow-y-auto divide-y divide-[#E8DFF5]">
                  {announcements.length === 0 ? (
                    <p className="px-4 py-8 text-center text-xs text-[#625874]">
                      {isEn
                        ? 'No new announcements from admin yet.'
                        : 'Belum ada pemberitahuan terbaru dari admin.'}
                    </p>
                  ) : (
                    announcements.map((item) => (
                      <div key={item.id} className="px-4 py-3.5 hover:bg-[#FAF9FC]">
                        <p className="text-sm font-semibold text-[#221B30]">{item.title}</p>
                        <p className="text-xs text-[#625874] mt-1 leading-relaxed">
                          {item.message}
                        </p>
                        <p className="text-[11px] text-[#6E6482] mt-1.5">
                          {formatTimestamp(item.createdAt, lang)}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Mobile direct "Cek Pesanan" button (icon + small label) */}
          <button
            type="button"
            onClick={onOpenTracker}
            aria-label={isEn ? 'Track Order' : 'Cek Pesanan'}
            className="md:hidden inline-flex flex-col items-center justify-center gap-0.5 min-h-[40px] min-w-[40px] px-1.5 rounded-lg text-[#403652] hover:bg-[#F3EFFA] hover:text-[#221B30] transition-colors shrink-0 cursor-pointer"
          >
            <Package className="w-4 h-4 shrink-0" />
            <span className="text-[10px] leading-none font-medium whitespace-nowrap">
              {isEn ? 'Track Order' : 'Cek Pesanan'}
            </span>
          </button>

          {/* Admin-only link on desktop */}
          {isAdmin && (
            <Link
              to="/admin"
              aria-label={isEn ? 'Admin Panel' : 'Panel Admin'}
              title={isEn ? 'Admin Panel' : 'Panel Admin'}
              className="hidden md:inline-flex items-center justify-center gap-1.5 min-h-[40px] min-w-[40px] px-2 lg:px-3 rounded-lg bg-[#EDE7F8] text-[#543991] text-xs lg:text-sm font-semibold hover:bg-[#E0D4F5] transition-colors whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span className="hidden lg:inline">{isEn ? 'Admin Panel' : 'Panel Admin'}</span>
            </Link>
          )}

          {/* Desktop secondary action: Cek Pesanan */}
          <button
            type="button"
            onClick={onOpenTracker}
            className="hidden md:inline-flex items-center justify-center min-h-[40px] px-2.5 lg:px-3.5 rounded-lg border border-[#E8DFF5] bg-white text-[#403652] text-[13px] lg:text-sm font-medium hover:bg-[#F3EFFA] hover:text-[#221B30] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C5CBF]"
          >
            {isEn ? 'Track Order' : 'Cek Pesanan'}
          </button>

          {/* Desktop primary action: Beli Robux */}
          <a
            href="#harga"
            className="hidden md:inline-flex items-center justify-center min-h-[40px] px-3 lg:px-4 rounded-lg bg-[#7C5CBF] text-white text-[13px] lg:text-sm font-semibold hover:bg-[#6A4BAE] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C5CBF]"
          >
            {isEn ? 'Buy Robux' : 'Beli Robux'}
          </a>

          {/* Mobile hamburger button */}
          <button
            type="button"
            aria-label={
              mobileOpen
                ? isEn
                  ? 'Close menu'
                  : 'Tutup menu'
                : isEn
                  ? 'Open menu'
                  : 'Buka menu'
            }
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((prev) => !prev)}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg text-[#221B30] hover:bg-[#F3EFFA] transition-colors cursor-pointer shrink-0"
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
              className="flex items-center min-h-[40px] py-2 text-sm font-medium text-[#403652] hover:text-[#7C5CBF] transition-colors"
            >
              {item.label}
            </a>
          ))}
          <div className="pt-2 space-y-2">
            <a
              href="#harga"
              onClick={() => setMobileOpen(false)}
              className="w-full min-h-[40px] inline-flex items-center justify-center py-2.5 px-4 rounded-lg bg-[#7C5CBF] text-white text-sm font-semibold hover:bg-[#6A4BAE] transition-colors"
            >
              {isEn ? 'Buy Robux' : 'Beli Robux'}
            </a>
            <PWAInstallButton
              label={isEn ? 'Download App' : 'Download Aplikasi'}
              className="w-full min-h-[40px] justify-center"
            />
            <button
              type="button"
              onClick={() => {
                toggleLang();
                setMobileOpen(false);
              }}
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-[#E8DFF5] bg-[#FAF9FC] text-sm font-semibold text-[#403652] hover:bg-[#F3EFFA] transition-colors cursor-pointer"
            >
              <Globe className="w-4 h-4 text-[#7C5CBF]" />
              <span>{isEn ? 'Language: English → ID' : 'Bahasa: Indonesia → EN'}</span>
            </button>
            {isAdmin && (
              <Link
                to="/admin"
                onClick={() => setMobileOpen(false)}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#EDE7F8] text-[#543991] text-sm font-semibold hover:bg-[#E0D4F5] transition-colors"
              >
                <ShieldCheck className="w-4 h-4" />
                {isEn ? 'Admin Panel' : 'Panel Admin'}
              </Link>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
