// Only static shell assets may be cached. Authenticated inventory and photos stay private.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
