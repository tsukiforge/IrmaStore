import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useLanguage } from '../i18n/LanguageContext';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  const { lang } = useLanguage();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 rounded-xl bg-[#FEF3C7] border border-[#F59E0B]/30 px-3.5 py-2 text-xs font-medium text-[#92400E] shadow-sm">
      {lang === 'en'
        ? 'Offline mode — showing saved data.'
        : 'Mode offline — menampilkan data tersimpan.'}
    </div>
  );
}
