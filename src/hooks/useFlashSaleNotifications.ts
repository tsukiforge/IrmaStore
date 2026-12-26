import { useEffect, useRef } from 'react';
import { PromoRecord } from '../types/store';
import { showBrowserNotification } from '../lib/firebase';
import { toMillis } from '../utils/promo';
import {
  buildFlashSaleNotification,
  getFlashSaleCycleId,
  getFlashSaleNotificationPhase,
  getFlashSaleWarningTimeMs,
  hasFlashNotifBeenSent,
  isRecentlyEndedFlashSale,
  markFlashNotifSent,
  PromoNotificationPayload,
} from '../utils/promoNotifications';

interface UseFlashSaleNotificationsOptions {
  flashSale: PromoRecord | null;
  scope: 'client' | 'admin';
  enabled?: boolean;
  onEvent?: (payload: PromoNotificationPayload, cycleId: string) => void;
  showLocalNotification?: boolean;
  lang?: 'id' | 'en';
}

/**
 * Watches the live promos/flash-sale document and fires zero-delay lifecycle alerts:
 * - "ending_soon": reminder that the discount is about to end with checkout & WhatsApp CTA
 * - "ended": thank-you notice after the flash sale finishes
 * Deduplicated per sale cycle in localStorage so notifications never fire twice.
 */
export function useFlashSaleNotifications({
  flashSale,
  scope,
  enabled = true,
  onEvent,
  showLocalNotification = true,
  lang = 'id',
}: UseFlashSaleNotificationsOptions): void {
  const onEventRef = useRef(onEvent);
  const sawActiveCycleRef = useRef<string | null>(null);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!enabled || !flashSale || !flashSale.isActive || flashSale.autoApply !== true) return;
    const cycleId = getFlashSaleCycleId(flashSale);
    const startMs = toMillis(flashSale.startsAt);
    const endMs = toMillis(flashSale.endsAt);
    if (!cycleId || startMs === null || endMs === null || endMs <= startMs) return;

    const warningMs = getFlashSaleWarningTimeMs(startMs, endMs);

    const evaluate = () => {
      const nowMs = Date.now();
      const phase = getFlashSaleNotificationPhase(flashSale, nowMs);

      if (phase === 'active' || phase === 'ending_soon') {
        sawActiveCycleRef.current = cycleId;
      }

      if (phase === 'ending_soon' && !hasFlashNotifBeenSent(scope, cycleId, 'ending_soon')) {
        markFlashNotifSent(scope, cycleId, 'ending_soon');
        const payload = buildFlashSaleNotification('ending_soon', flashSale, new Date(nowMs), lang);
        if (showLocalNotification) {
          void showBrowserNotification(payload.title, payload.message, {
            url: payload.url,
            tag: payload.tag,
            playSound: true,
          });
        }
        onEventRef.current?.(payload, cycleId);
      }

      const shouldNotifyEnded =
        phase === 'ended' &&
        (sawActiveCycleRef.current === cycleId || isRecentlyEndedFlashSale(flashSale, nowMs));

      if (shouldNotifyEnded && !hasFlashNotifBeenSent(scope, cycleId, 'ended')) {
        markFlashNotifSent(scope, cycleId, 'ended');
        const payload = buildFlashSaleNotification('ended', flashSale, new Date(nowMs), lang);
        if (showLocalNotification) {
          void showBrowserNotification(payload.title, payload.message, {
            url: payload.url,
            tag: payload.tag,
            playSound: true,
          });
        }
        onEventRef.current?.(payload, cycleId);
      }
    };

    evaluate();

    const timers: number[] = [];
    const nowMs = Date.now();

    if (nowMs < warningMs) {
      timers.push(
        window.setTimeout(evaluate, Math.min(warningMs - nowMs + 150, 2_147_483_647))
      );
    }
    if (nowMs < endMs) {
      timers.push(window.setTimeout(evaluate, Math.min(endMs - nowMs + 250, 2_147_483_647)));
    }

    const onWake = () => evaluate();
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [
    enabled,
    scope,
    showLocalNotification,
    lang,
    flashSale?.isActive,
    flashSale?.autoApply,
    flashSale?.discountValue,
    flashSale?.startsAt,
    flashSale?.endsAt,
    Array.isArray(flashSale?.targetRobux) ? flashSale.targetRobux.join(',') : '',
  ]);
}
