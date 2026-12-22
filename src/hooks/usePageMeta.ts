import { useEffect } from 'react';

interface PageMetaOptions {
  title: string;
  noindex?: boolean;
}

const DEFAULT_TITLE = 'Beli Robux Murah & Aman via Username | ArmetStore';

export function usePageMeta({ title, noindex = false }: PageMetaOptions) {
  useEffect(() => {
    document.title = title;
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, [title]);

  useEffect(() => {
    if (!noindex) return;

    const existing = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    let created: HTMLMetaElement | null = null;
    let previousContent: string | null = null;

    if (existing) {
      previousContent = existing.getAttribute('content');
      existing.setAttribute('content', 'noindex');
    } else {
      created = document.createElement('meta');
      created.setAttribute('name', 'robots');
      created.setAttribute('content', 'noindex');
      document.head.appendChild(created);
    }

    return () => {
      if (created && created.parentNode) {
        created.parentNode.removeChild(created);
      } else if (existing) {
        if (previousContent === null) {
          existing.removeAttribute('content');
        } else {
          existing.setAttribute('content', previousContent);
        }
      }
    };
  }, [noindex]);
}
