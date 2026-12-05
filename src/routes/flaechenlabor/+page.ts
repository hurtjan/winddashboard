import { STATIC_BUILD } from '$lib/config/staticBuild';
// Nur im Browser: Worker, Rasterdaten per Range, keine Vorabdarstellung.
export const ssr = false;
// Statische Testversion: als leere Hülle vorgerendert.
export const prerender = STATIC_BUILD;
