const MAX_REQUESTS = 4;
const MAX_ENTRIES = 48;
const MAX_BYTES = 16 * 1024 * 1024;

export function thumbnailKey(client, user, item) {
  return JSON.stringify([client.base ?? '', user?.id, item.id, item.photoRevision ?? item.photos?.[0]?.id, 'thumbnail']);
}

export function createThumbnailLoader({Observer = globalThis.IntersectionObserver, urls = URL} = {}) {
  const targets = new Map(), flights = new Map(), cache = new Map();
  let active = 0, bytes = 0;
  const observer = Observer ? new Observer(entries => {
    for (const entry of entries) {
      const target = targets.get(entry.target);
      if (target) {
        if (!target.visible && entry.isIntersecting) target.failed = false;
        target.visible = entry.isIntersecting;
      }
    }
    update();
  }, {rootMargin: '0px 0px 200px 0px'}) : null;

  function evict(key) {
    const entry = cache.get(key);
    if (!entry) return;
    bytes -= entry.size;
    urls.revokeObjectURL(entry.url);
    cache.delete(key);
  }

  function present(node, target, url) {
    if (node.isConnected && target.current()) target.show(url);
    targets.delete(node);
    observer?.unobserve(node);
  }

  function complete(key, blob, signal) {
    if (signal.aborted) return;
    const matching = [...targets].filter(([,target]) => target.key === key && target.visible && target.current());
    if (!matching.length) return;
    if (matching[0][1].versioned && blob.size <= MAX_BYTES) {
      const url = urls.createObjectURL(blob);
      while (cache.size >= MAX_ENTRIES || bytes + blob.size > MAX_BYTES) evict(cache.keys().next().value);
      cache.set(key, {url, size: blob.size});
      bytes += blob.size;
      for (const [node,target] of matching) present(node, target, url);
    } else {
      // Older responses can omit a photo version. Let the view own those URLs.
      for (const [node,target] of matching) present(node, target, target.transientUrl(blob));
    }
  }

  function update() {
    const needed = new Set();
    for (const [node,target] of targets) {
      if (!target.visible || !target.current()) continue;
      const {key} = target, cached = cache.get(key);
      if (cached) {
        cache.delete(key);
        cache.set(key, cached);
        present(node, target, cached.url);
      } else if (!target.failed) needed.add(key);
    }
    for (const [key, controller] of flights) {
      if (!needed.has(key)) {
        flights.delete(key);
        controller.abort();
      }
    }
    for (const target of targets.values()) {
      if (active >= MAX_REQUESTS) break;
      const {key} = target;
      if (!target.visible || target.failed || !target.current() || flights.has(key)) continue;
      const controller = new AbortController();
      flights.set(key, controller);
      active++;
      let result;
      try { result = target.fetch(controller.signal); } catch (error) { result = Promise.reject(error); }
      Promise.resolve(result).then(blob => complete(key, blob, controller.signal)).catch(() => {
        if (controller.signal.aborted) return;
        for (const candidate of targets.values()) if (candidate.key === key) candidate.failed = true;
      }).finally(() => {
        active--;
        if (flights.get(key) === controller) flights.delete(key);
        update();
      });
    }
  }

  return {
    reset(keepKeys) {
      observer?.disconnect();
      targets.clear();
      for (const [key,controller] of flights) {
        if (keepKeys?.has(key)) continue;
        flights.delete(key);
        controller.abort();
      }
      for (const key of cache.keys()) if (!keepKeys?.has(key)) evict(key);
    },
    observe(node, target) {
      targets.set(node, {...target, visible: !observer});
      if (observer) observer.observe(node);
      else update();
    }
  };
}
