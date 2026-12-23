type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
};

export function isNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (typeof cap?.isNativePlatform === 'function') {
    return cap.isNativePlatform();
  }
  return window.location.protocol === 'capacitor:';
}

export function getApiBaseUrl(): string {
  if (!isNativePlatform()) return '';
  // When loaded from a remote live URL (CAPACITOR_SERVER_URL), relative /api paths already hit that server.
  if (
    window.location.protocol !== 'capacitor:' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
  ) {
    return '';
  }
  const raw = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';
  return raw.trim().replace(/\/+$/, '');
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl();
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${normalized}` : normalized;
}

export function isDmProxyUrl(url: string): boolean {
  const base = url.split('?')[0];
  return base.startsWith('/api/audio/dm/') || /\/api\/audio\/dm\//.test(base);
}
