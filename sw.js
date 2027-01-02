// Service worker minimal. Dibutuhkan Chrome supaya situs bisa dipasang sebagai aplikasi (Install).
// Semua permintaan diteruskan langsung ke jaringan, tidak ada cache.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
