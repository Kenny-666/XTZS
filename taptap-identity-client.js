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
      const promise = (async () => {
        try {
          const code = await new Promise((resolve, reject) => {
            controller.signal.addEventListener('abort', () => reject(new Error('Login cancelled')), { once:true });
            tap.login({ timeout:timeoutMs, success:result => resolve(result?.code), fail:() => reject(new Error('TapTap login failed')) });
          });
          if (current !== generation || controller.signal.aborted || typeof code !== 'string' || !code || code.length > 2048) return null;
          const response = await fetchImpl(url.href, { method:'POST', mode:'cors', credentials:'omit', cache:'no-store', redirect:'error',
            headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ code }), signal:controller.signal });
          if (!response.ok || current !== generation || controller.signal.aborted) return null;
          const result = await response.json();
          if (current !== generation || controller.signal.aborted || !marker(result?.accountId) || !marker(result?.sessionId) ||
              !Number.isSafeInteger(result.expiresAt) || result.expiresAt <= now() || result.expiresAt > now() + 300_000) return null;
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
