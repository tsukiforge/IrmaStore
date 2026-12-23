const DEFAULT_SITE_URL = 'https://armetstoreeee.my.id';

const envSiteUrl =
  typeof import.meta !== 'undefined' && import.meta.env
    ? (import.meta.env.VITE_SITE_URL as string | undefined)
    : undefined;

export const SITE_URL = (envSiteUrl || DEFAULT_SITE_URL).trim().replace(/\/+$/, '');
export const SITE_NAME = 'ArmettStore';
export const INSTAGRAM_URL = 'https://www.instagram.com/armettstore/';
export const OG_IMAGE_URL = `${SITE_URL}/og-image.png`;
export const SITE_LOGO_URL = `${SITE_URL}/pwa-512x512.png`;
