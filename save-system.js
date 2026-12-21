const XTZSSave = (() => {
  const VERSION = 2;
  const PROFILE_LIMIT = 64 * 1024;
  const RECORD_LIMIT = PROFILE_LIMIT + 4096;

  function fail(message, code = 'INVALID_SAVE') {
    throw Object.assign(new Error(message), { code });
  }

  function object(value) {
    if (!value || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === null || Object.getPrototypeOf(proto) === null;
  }

  function shape(value, required, optional = []) {
    return object(value) && required.every(key => Object.prototype.hasOwnProperty.call(value, key)) &&
      Object.keys(value).every(key => required.includes(key) || optional.includes(key));
  }

  function integer(value, max = Number.MAX_SAFE_INTEGER) {
    return Number.isSafeInteger(value) && value >= 0 && value <= max;
  }

  function id(value) {
    return typeof value === 'string' && value.length <= 256 && value.trim() === value &&
      value.length > 0 && !/[\x00-\x1f\x7f]/.test(value);
  }

  function checkVersion(value) {
    if (object(value) && Number.isInteger(value.schemaVersion) && value.schemaVersion > VERSION) {
      fail('Save requires a newer version of the game', 'NEWER_SAVE');
    }
  }

  function parse(raw, limit) {
    if (typeof raw !== 'string' || raw.length > limit) fail('Save exceeds its size limit or is not text');
    try {
      return JSON.parse(raw);
    } catch {
      fail('Invalid save JSON');
    }
  }

  // Canonical JSON sorts object keys and rejects data JSON would silently discard or coerce.
  function canonical(value, limit) {
    let nodes = 0;
    let length = 0;
    function token(text) {
      length += text.length;
      if (length > limit) fail('Save exceeds its size limit');
      return text;
    }
    function visit(item, depth) {
      if (++nodes > 8192 || depth > 24) fail('Save structure exceeds its limits');
      if (item === null || typeof item === 'boolean' || Number.isFinite(item) ||
          (typeof item === 'string' && item.length <= limit)) return token(JSON.stringify(item));
      if (Array.isArray(item) && item.length <= 512) {
        token('[');
        token(']');
        const items = [];
        for (let i = 0; i < item.length; i++) {
          if (i) token(',');
          items.push(visit(item[i], depth + 1));
        }
        return `[${items.join(',')}]`;
      }
      if (object(item)) {
        const keys = Object.keys(item).sort();
        if (keys.length > 512 || keys.some(key => key.length > 256)) fail('Save object exceeds its limits');
        token('{');
        token('}');
        const fields = keys.map((key, i) => {
          if (i) token(',');
          const name = token(JSON.stringify(key));
          token(':');
          return `${name}:${visit(item[key], depth + 1)}`;
        });
        return `{${fields.join(',')}}`;
      }
      fail('Save contains unsupported data');
    }
    return visit(value, 0);
  }

  function checksum(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function profileBody(profile) {
    checkVersion(profile);
    if (!shape(profile, ['schemaVersion', 'gameId', 'revisionId', 'savedAt', 'meta', 'campaign'], ['checksum']) ||
        profile.schemaVersion !== VERSION || profile.gameId !== 'xtzs' || !id(profile.revisionId) ||
        !integer(profile.savedAt, 8640000000000000) || !shape(profile.meta, ['cleared']) || !integer(profile.meta.cleared) ||
        !shape(profile.campaign, ['runId', 'status', 'checkpoint']) || !id(profile.campaign.runId)) fail('Invalid save profile');
    const { status, checkpoint } = profile.campaign;
    if (status === 'checkpoint' ? !object(checkpoint) :
        (status !== 'reset' && status !== 'completed') || checkpoint !== null) fail('Invalid campaign state');
    const { checksum: ignored, ...body } = profile;
    return body;
  }

  function seal(body, limit) {
    return { ...body, checksum: checksum(canonical(body, limit)) };
  }

  function encode(profile) {
    return canonical(seal(profileBody(profile), PROFILE_LIMIT), PROFILE_LIMIT);
  }

  function decode(raw, validateCheckpoint) {
    const profile = parse(raw, PROFILE_LIMIT);
    const body = profileBody(profile);
    if (seal(body, PROFILE_LIMIT).checksum !== profile.checksum) fail('Profile checksum mismatch');
    if (body.campaign.status !== 'checkpoint') return profile;
    if (typeof validateCheckpoint !== 'function') fail('Checkpoint validator is required');
    const checkpoint = validateCheckpoint(body.campaign.checkpoint);
    if (!object(checkpoint)) fail('Invalid checkpoint');
    body.campaign.checkpoint = checkpoint;
    return JSON.parse(encode(body));
  }

  let nextId = 0;
  function newId() {
    const crypto = globalThis.crypto;
    if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
    if (typeof crypto?.getRandomValues === 'function') {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    }
    return `${Date.now().toString(36)}-${(++nextId).toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  function makeProfile({ previous, checkpoint = null, cleared = previous?.meta.cleared ?? 0,
    status = checkpoint === null ? 'reset' : 'checkpoint', runId, now = Date.now } = {}) {
    if (previous != null) profileBody(previous);
    return JSON.parse(encode({
      schemaVersion: VERSION, gameId: 'xtzs', revisionId: newId(),
      savedAt: typeof now === 'function' ? now() : now,
      meta: { cleared },
      campaign: { runId: runId === undefined ? (status !== 'reset' && previous?.campaign.runId || newId()) : runId,
        status, checkpoint },
    }));
  }

  function createStore({ storage, key, validateCheckpoint }) {
    if (typeof storage?.getItem !== 'function' || typeof storage?.setItem !== 'function' || !id(key) ||
        typeof validateCheckpoint !== 'function') throw new TypeError('Expected storage, key, and validateCheckpoint');
    const headKey = `${key}:head`;
    const slots = [`${key}:0`, `${key}:1`];
    const backupKey = `${key}:backup`;

    function validateRecord(record) {
      if (!shape(record, ['profile', 'base', 'dirty'], ['attemptedAt', 'owner', 'createUnconfirmed']) ||
          typeof record.dirty !== 'boolean' || ('createUnconfirmed' in record && record.createUnconfirmed !== true) ||
          !(record.base === null || (shape(record.base, ['uuid', 'fileId']) && id(record.base.uuid) && id(record.base.fileId))) ||
          ('attemptedAt' in record && !integer(record.attemptedAt, 8640000000000000)) ||
          ('owner' in record && !id(record.owner))) fail('Invalid local save record');
    }

    function inspectRecord(value) {
      checkVersion(value?.record?.profile);
      validateRecord(value?.record);
      if (!shape(value, ['schemaVersion', 'sequence', 'record', 'checksum']) || value.schemaVersion !== VERSION ||
          !integer(value.sequence) || value.sequence === 0) fail('Invalid local save slot');
      const { checksum: digest, ...body } = value;
      if (seal(body, RECORD_LIMIT).checksum !== digest) fail('Local save checksum mismatch');
      return { sequence: value.sequence, record: { ...value.record,
        profile: decode(canonical(value.record.profile, PROFILE_LIMIT), validateCheckpoint) } };
    }

    function read(storageKey, limit, inspect) {
      const raw = storage.getItem(storageKey);
      if (raw == null) return { exists: false };
      try {
        const value = parse(raw, limit);
        checkVersion(value);
        return { exists: true, value: inspect(value) };
      } catch (error) {
        if (error?.code === 'NEWER_SAVE') throw error;
        return { exists: true };
      }
    }

    function scan() {
      const head = read(headKey, RECORD_LIMIT, value => {
        if (!shape(value, ['schemaVersion', 'slot', 'sequence']) || value.schemaVersion !== VERSION ||
            !integer(value.slot, 1) || !integer(value.sequence) || value.sequence === 0) fail('Invalid save head');
        return value;
      });
      const candidates = slots.map((slotKey, slot) => ({ ...read(slotKey, RECORD_LIMIT, inspectRecord), slot }));
      let current = candidates.find(candidate => candidate.value && candidate.slot === head.value?.slot &&
        candidate.value.sequence === head.value.sequence);
      if (!current) current = candidates.filter(candidate => candidate.value)
        .sort((a, b) => b.value.sequence - a.value.sequence)[0];
      return { current, exists: head.exists || candidates.some(candidate => candidate.exists),
        sequence: Math.max(head.value?.sequence ?? 0, ...candidates.map(candidate => candidate.value?.sequence ?? 0)) };
    }

    function write(storageKey, raw) {
      storage.setItem(storageKey, raw);
      if (storage.getItem(storageKey) !== raw) fail('Save write could not be verified', 'SAVE_WRITE_FAILED');
    }

    function snapshot(record, sequence) {
      validateRecord(record);
      const profile = decode(encode(record.profile), validateCheckpoint);
      const body = { schemaVersion: VERSION, sequence, record: { ...record, profile } };
      return canonical(seal(body, RECORD_LIMIT), RECORD_LIMIT);
    }

    return {
      load() {
        const { current, exists } = scan();
        if (current) return current.value.record;
        if (exists) fail('No recoverable local save');
        return null;
      },
      commit(record, { clearUnconfirmedCreate = false, markUnconfirmedCreate = false } = {}) {
        const { current, exists, sequence } = scan();
        if (!current && exists) fail('No recoverable local save');
        if (!integer(sequence + 1)) fail('Local save sequence exhausted');
        validateRecord(record);
        const previous = current?.value.record;
        const { createUnconfirmed: ignored, ...next } = record;
        // Gameplay may commit from a cached record while the network call is in flight.
        record = next;
        if (markUnconfirmedCreate === true || (clearUnconfirmedCreate !== true &&
            previous?.createUnconfirmed && previous.owner === record.owner)) record.createUnconfirmed = true;
        const slot = current ? 1 - current.slot : 0;
        write(slots[slot], snapshot(record, sequence + 1));
        write(headKey, JSON.stringify({ schemaVersion: VERSION, slot, sequence: sequence + 1 }));
      },
      backup(record) {
        scan();
        read(backupKey, RECORD_LIMIT, inspectRecord);
        write(backupKey, snapshot(record, 1));
      },
    };
  }

  return { createStore, encode, decode, makeProfile, newId };
})();

if (typeof module === 'object' && module.exports) module.exports = XTZSSave;
