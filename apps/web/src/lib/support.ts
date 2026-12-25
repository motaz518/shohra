// Public support channels. Override in production through Vite env vars.
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

export const SUPPORT_EMAIL = env.VITE_SUPPORT_EMAIL || 'support@shohra.com';
export const SUPPORT_WHATSAPP = env.VITE_SUPPORT_WHATSAPP || 'https://wa.me/966500000000';
export const SUPPORT_PHONE = env.VITE_SUPPORT_PHONE || '+966 50 000 0000';
export const SUPPORT_TELEGRAM = env.VITE_SUPPORT_TELEGRAM || 'https://t.me/shohra_support';
