const XTZSTapIdentity = (() => {
  const marker = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(value);

  function create({ tap, endpoint, fetchImpl = globalThis.fetch, now = Date.now, timeoutMs = 8000 }) {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/taptap/session' ||
        !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new TypeError('Invalid TapTap identity configuration');
    let generation = 0, session = null, flight = null;

    function invalidate() {
      generation++;
      session = null;
      flight?.controller.abort();
      flight = null;
    }

    function getVerifiedSession() {
      if (!session || now() >= session.expiresAt) return null;
      return { accountId:session.accountId, sessionId:session.sessionId };
    }

    function refresh() {
      if (flight) return flight.promise;
      session = null;
      if (typeof tap?.login !== 'function' || typeof fetchImpl !== 'function') return Promise.resolve(null);
      const current = ++generation;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      const cancelled = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve(null), { once:true }));
      const active = () => current === generation && !controller.signal.aborted;
      async function exchange() {
        const code = await new Promise(resolve => {
          tap.login({ timeout:timeoutMs, success:result => resolve(result?.code), fail:() => resolve(null) });
        });
        if (!active() || typeof code !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(code)) return null;
        const response = await fetchImpl(url.href, { method:'POST', mode:'cors', credentials:'omit', cache:'no-store', redirect:'error',
          headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ code }), signal:controller.signal });
        return active() && response.ok ? response.json() : null;
      }
      const promise = (async () => {
        try {
          const result = await Promise.race([cancelled, exchange()]);
          const time = now();
          if (!active() || !marker(result?.accountId) || !marker(result?.sessionId) ||
              !Number.isSafeInteger(result.expiresAt) || result.expiresAt <= time || result.expiresAt > time + 300_000) return null;
          session = { accountId:result.accountId, sessionId:result.sessionId, expiresAt:result.expiresAt };
          return getVerifiedSession();
        } catch {
          return null;
        } finally {
          clearTimeout(timeout);
          if (generation === current) flight = null;
        }
      })();
      flight = { promise, controller };
      return promise;
    }

    return { refresh, invalidate, getVerifiedSession };
  }

  return { create };
})();

if (typeof module === 'object' && module.exports) module.exports = XTZSTapIdentity;
