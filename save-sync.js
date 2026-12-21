const XTZSSaveSync = (() => {
  const COOLDOWN = 65_000;
  const RETRY_DELAYS = [5_000, 15_000, 30_000, 60_000];
  const ABANDONED = Symbol('abandoned');

  function sameEntry(a, b) {
    return a === b || (!!a && !!b && a.uuid === b.uuid && a.fileId === b.fileId);
  }

  function createSync({ adapter, store, getOwner, owner, codec, validateCheckpoint,
    canApply = () => true, onChange = () => {}, allowRead = false, allowWrite = false,
    now = Date.now, schedule = setTimeout, cancel = clearTimeout }) {
    // Undefined remote means unknown; null means an authoritative empty list.
    let state = { status: 'idle', local: null, remote: undefined };
    let stopped = false;
    let flight;
    let queued = false;
    let timer;
    let retries = 0;
    let pending;
    let conflict;
    let lastAttempt;
    let futureAttempt;

    function clearTimer() {
      if (!timer) return;
      const { handle } = timer;
      timer = undefined;
      cancel(handle);
    }

    function dispose() {
      stopped = true;
      queued = false;
      pending = conflict = undefined;
      state = { status: 'disposed', local: null, remote: undefined };
      clearTimer();
    }

    function guard() {
      if (!stopped && owner != null && owner !== '') {
        try {
          if (getOwner() === owner) return;
        } catch {
          // Without a verified current owner, fail closed.
        }
      }
      dispose();
      throw ABANDONED;
    }

    async function call(fn) {
      guard();
      try {
        return await fn();
      } finally {
        guard();
      }
    }

    function load() {
      guard();
      const record = store.load();
      guard();
      if (record?.owner !== undefined && record.owner !== owner) {
        throw Object.assign(new Error('Local save belongs to another owner'), { code: 'OWNER_MISMATCH' });
      }
      return record;
    }

    function persist(method, record, options) {
      guard();
      store[method]({ ...record, owner }, options);
      guard();
      return method === 'commit' ? load() : undefined;
    }

    function getState() {
      const copy = profile => profile == null ? profile : JSON.parse(JSON.stringify(profile));
      return { ...state, local: copy(state.local), remote: copy(state.remote) };
    }

    function report(status, local, remote, details) {
      guard();
      state = { status, local: local?.profile ?? null, remote: remote?.profile ?? remote, ...details };
      try {
        const notification = onChange(getState());
        if (notification?.then) void Promise.resolve(notification).catch(() => {});
      } catch {
        // UI failures must not turn committed saves into failed sync attempts.
      }
    }

    function wake(nextAt, choice, displayed) {
      guard();
      clearTimer();
      const ticket = {};
      timer = ticket;
      ticket.handle = schedule(() => {
        if (timer !== ticket) return;
        timer = undefined;
        void start(choice, displayed, false);
      }, Math.max(0, nextAt - now()));
    }

    async function readRemote() {
      const matches = await call(() => adapter.list());
      guard();
      if (!Array.isArray(matches) || matches.some(entry =>
        typeof entry?.uuid !== 'string' || !entry.uuid || typeof entry.fileId !== 'string' || !entry.fileId)) {
        throw Object.assign(new Error('Invalid archive listing'), { code: 'INVALID_LIST' });
      }
      if (matches.length > 1) return { status: 'duplicates' };
      if (!matches.length) return null;
      const entry = { ...matches[0] };
      const raw = await call(() => adapter.download(entry));
      guard();
      try {
        const profile = codec.decode(raw, validateCheckpoint);
        if (typeof profile?.revisionId !== 'string' || !profile.revisionId) throw new Error('Missing save revision');
        return { entry, profile, encoded: codec.encode(profile) };
      } catch (error) {
        return { status: error?.code === 'NEWER_SAVE' ? 'newer-cloud' : 'unreadable-cloud' };
      }
    }

    function attemptStamp(record) {
      const stamp = Math.max(record?.attemptedAt ?? -Infinity, lastAttempt ?? -Infinity);
      return Number.isFinite(stamp) ? stamp : undefined;
    }

    function cooldown(record) {
      const stamp = attemptStamp(record);
      if (stamp === undefined) return 0;
      const time = now();
      if (futureAttempt?.stamp === stamp) return futureAttempt.nextAt;
      if (stamp <= time) return stamp + COOLDOWN;
      // A wall-clock rollback must not cause an immediate upload or an unbounded wait.
      futureAttempt = { stamp, nextAt: time + COOLDOWN };
      return futureAttempt.nextAt;
    }

    function samePayload(local, remote) {
      const { revisionId, savedAt } = remote.profile;
      return codec.encode({ ...local.profile, revisionId, savedAt }) === remote.encoded;
    }

    function sameSnapshot(a, b) {
      return a === b || (!!a && !!b && sameEntry(a.entry, b.entry) && a.encoded === b.encoded);
    }

    function showConflict(local, remote) {
      conflict = { local: codec.encode(local.profile), remote };
      report('conflict', local, remote);
    }

    function finish(status, local, remote, details) {
      conflict = undefined;
      retries = 0;
      report(status, local, remote, details);
    }

    function accept(local, remote, backup) {
      if (!canApply()) {
        report('deferred', local, remote);
        return;
      }
      if (backup && local) {
        persist('backup', local);
        const latest = load();
        if (!latest || codec.encode(latest.profile) !== codec.encode(local.profile)) return refresh(latest, remote);
        local = latest;
        if (!canApply()) return report('deferred', local, remote);
      }
      const base = baseOf(remote);
      const attemptedAt = attemptStamp(local);
      const { createUnconfirmed: ignored, ...previous } = local ?? {};
      const record = { ...previous, profile: remote.profile, base, dirty: false,
        ...(attemptedAt === undefined ? {} : { attemptedAt }) };
      const accepted = persist('commit', record, { clearUnconfirmedCreate: true });
      if (!accepted || accepted.dirty || !sameEntry(accepted.base, base) ||
          codec.encode(accepted.profile) !== remote.encoded) return refresh(accepted, remote);
      finish('synced', accepted, remote);
    }

    function baseOf(remote) {
      return remote ? { uuid: remote.entry.uuid, fileId: remote.entry.fileId } : null;
    }

    function refresh(local, remote) {
      finish('pending', local, remote);
    }

    function acknowledge(local, remote, dirty) {
      const base = baseOf(remote);
      let record = local;
      const attemptedAt = attemptStamp(local);
      if (local.dirty !== dirty || !sameEntry(local.base, base) || local.attemptedAt !== attemptedAt || local.createUnconfirmed) {
        const { createUnconfirmed: ignored, ...previous } = local;
        record = persist('commit', { ...previous, base, dirty, ...(attemptedAt === undefined ? {} : { attemptedAt }) },
          { clearUnconfirmedCreate: true });
        if (record?.profile.revisionId !== local.profile.revisionId || record.dirty !== dirty ||
            !sameEntry(record.base, base)) return refresh(record, remote);
      }
      if (dirty) {
        const nextAt = cooldown(record);
        if (nextAt > now()) {
          finish('cooldown', record, remote, { nextAt });
          wake(nextAt);
        } else {
          finish('pending', record, remote);
          queued = true;
        }
      } else finish('synced', record, remote);
    }

    function confirm(local, remote) {
      if (!local || !remote) return false;
      const attempt = pending;
      if (samePayload(local, remote)) {
        pending = undefined;
        acknowledge(local, remote, false);
        return true;
      }
      if (attempt && local.dirty && remote.encoded === attempt.encoded &&
          (!attempt.uuid || remote.entry.uuid === attempt.uuid) && sameEntry(local.base, attempt.base)) {
        pending = undefined;
        acknowledge(local, remote, true);
        return true;
      }
      return false;
    }

    function errorCode(error) {
      return String(error?.code ?? error?.errCode ?? error?.status ?? '');
    }

    function retryable(error) {
      if (error?.retryable === false) return false;
      const code = errorCode(error);
      if (code === '400001' || error?.retryable === true) return true;
      if (error instanceof TypeError || ['AUTH', 'UNAUTHORIZED', 'FORBIDDEN', 'UNSUPPORTED',
        'INVALID_ARGUMENT', 'TOO_LARGE', 'INVALID_LIST', 'INVALID_RESPONSE', 'INVALID_SAVE',
        'NEWER_SAVE', 'INACTIVE'].includes(code.toUpperCase())) return false;
      return !/^4\d+$/.test(code) || ['408', '425', '429'].includes(code);
    }

    async function upload(local, remote, resolving, context) {
      if (allowWrite !== true) {
        report('read-only', local, remote);
        return;
      }
      const nextAt = cooldown(local);
      if (nextAt > now()) {
        report('cooldown', local, remote, { nextAt });
        wake(nextAt, resolving ? 'local' : undefined, conflict);
        return;
      }
      if (!remote && local.createUnconfirmed) {
        context.stage = 'read';
        throw Object.assign(new Error('Prior archive creation is still unconfirmed'), { code: 'UNCONFIRMED' });
      }
      const encoded = codec.encode(local.profile);
      if (resolving && remote) {
        persist('backup', { profile: remote.profile, base: baseOf(remote), dirty: false });
        const latest = load();
        if (!latest || codec.encode(latest.profile) !== encoded || !sameEntry(latest.base, local.base) ||
            latest.attemptedAt !== local.attemptedAt || latest.dirty !== local.dirty ||
            latest.createUnconfirmed !== local.createUnconfirmed) return refresh(latest, remote);
      }
      const attemptedAt = now();
      // A lost callback or stale listing cannot prove that a create will never become visible.
      const createUnconfirmed = !remote || local.createUnconfirmed;
      const record = persist('commit', { ...local, dirty: true, attemptedAt,
        ...(createUnconfirmed ? { createUnconfirmed } : {}) }, { markUnconfirmedCreate: !remote });
      if (record?.attemptedAt !== attemptedAt || record.createUnconfirmed !== createUnconfirmed ||
          !record.dirty || !sameEntry(record.base, local.base) ||
          codec.encode(record.profile) !== encoded) return refresh(record, remote);
      lastAttempt = attemptedAt;
      futureAttempt = undefined;
      pending = { encoded, base: record.base, uuid: remote?.entry.uuid };
      context.stage = 'upload';
      await call(() => adapter.upload(remote?.entry ?? null, encoded, 'XTZS campaign save'));
      guard();
      context.stage = 'read';
      const confirmed = await readRemote();
      guard();
      context.stage = 'local';
      const latest = load();
      if (confirmed?.status) {
        finish(confirmed.status, latest, undefined);
      } else if (confirmed && confirmed.encoded === encoded &&
          (!remote || confirmed.entry.uuid === remote.entry.uuid) && confirm(latest, confirmed)) {
        return;
      } else {
        // An SDK success is not proof that the uploaded revision is visible.
        context.stage = 'read';
        throw Object.assign(new Error('Upload not confirmed'), { code: 'UNCONFIRMED' });
      }
    }

    async function run(choice, displayed, manual) {
      const context = { stage: 'local' };
      let local;
      let remote;
      try {
        guard();
        clearTimer();
        if (manual) retries = 0;
        local = load();
        if (allowRead !== true) return finish('read-disabled', local, undefined);
        report('syncing', local, undefined);
        context.stage = 'read';
        remote = await readRemote();
        guard();
        context.stage = 'local';
        local = load();
        if (remote?.status) return finish(remote.status, local, undefined);
        if (choice && (!local || codec.encode(local.profile) !== displayed.local || !sameSnapshot(remote, displayed.remote))) {
          // Do not use consent to overwrite a snapshot that was not shown to the player.
          if (local && (remote || local.base)) return showConflict(local, remote);
          return finish('stale', local, remote);
        }
        if (confirm(local, remote)) return;
        if (choice === 'cloud') return remote && accept(local, remote, true);
        if (choice === 'local') {
          await upload(local, remote, true, context);
          guard();
          return;
        }
        if (!local) return remote ? accept(local, remote, false) : finish('empty', local, remote);
        if (remote && !local.dirty) return accept(local, remote, false);
        if (!sameEntry(local.base, baseOf(remote))) return showConflict(local, remote);
        if (!local.dirty) return finish('local', local, remote);
        await upload(local, remote, false, context);
        guard();
      } catch (error) {
        if (error === ABANDONED) return;
        try {
          guard();
          if (context.stage !== 'local') {
            const failure = context.stage;
            context.stage = 'local';
            local = load();
            const limited = failure === 'upload' && errorCode(error) === '400001';
            if (limited) {
              lastAttempt = Math.max(attemptStamp(local) ?? 0, now());
              futureAttempt = undefined;
            }
            if (failure === 'upload' && (limited || error?.operation === 'writeFile')) {
              // A throttled create or a failure during local staging did not create a slot.
              const rejected = pending;
              pending = undefined;
              if (local && (limited || (rejected && !rejected.uuid && local.createUnconfirmed))) {
                const { createUnconfirmed: ignored, ...previous } = local;
                const clearUnconfirmedCreate = !!rejected && !rejected.uuid;
                local = persist('commit', { ...(clearUnconfirmedCreate ? previous : local), attemptedAt: lastAttempt },
                  { clearUnconfirmedCreate });
              }
            }
            if (retryable(error) && retries < RETRY_DELAYS.length) {
              const nextAt = Math.max(now() + RETRY_DELAYS[retries++], limited ? cooldown(local) : 0);
              report(limited ? 'cooldown' : 'retrying', local, undefined, { nextAt, error });
              wake(nextAt, choice, displayed);
              return;
            }
            return report('error', local, undefined, { error });
          }
          report('error', local, undefined, { error });
        } catch (localError) {
          if (localError !== ABANDONED) report('error', local, undefined, { error: localError });
        }
      }
    }

    function start(choice, displayed, manual) {
      if (stopped) return Promise.resolve(getState());
      if (flight) return flight;
      flight = Promise.resolve().then(() => run(choice, displayed, manual)).finally(() => {
        flight = undefined;
        if (queued && !stopped) {
          queued = false;
          void sync();
        }
      }).then(getState);
      return flight;
    }

    function sync({ manual = false } = {}) {
      return start(undefined, undefined, manual);
    }

    function resolve(choice) {
      if (choice !== 'local' && choice !== 'cloud') throw new TypeError('Expected local or cloud');
      if (flight) return flight;
      if (!conflict || (choice === 'cloud' && !conflict.remote)) return Promise.resolve(getState());
      return start(choice, conflict, true);
    }

    function changed() {
      if (flight && !stopped) queued = true;
      return sync();
    }

    return { sync, resolve, dispose, getState, changed };
  }

  return { createSync };
})();

if (typeof module === 'object' && module.exports) module.exports = XTZSSaveSync;
