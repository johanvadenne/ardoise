// Offline-first PWA over IndexedDB: there is nothing meaningful to render
// on a server that doesn't have the device's local data.
export const ssr = false;
export const prerender = false;
