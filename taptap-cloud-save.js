const XTZSTapArchive = (() => {
  const archiveName = 'xtzs_profile_v2';
  let pathPrefix;
  let sequence = 0;

  function nonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function archiveError(operation, code, message) {
    return Object.assign(new Error(`${operation}: ${message}`), { operation, code });
  }

  function sdkError(operation, failure) {
    const codes = [failure?.errno, failure?.errCode, failure?.code, failure];
    const code = codes.find(value => Number.isFinite(value) || nonEmptyString(value));
    const message = failure?.errMsg || failure?.message || (typeof failure === 'string' && failure);
    return archiveError(operation, code === undefined ? 'SDK_ERROR' : String(code), message || 'TapTap SDK call failed');
  }

  function createAdapter(tap, { timeoutMs = 15000, isActive = () => true } = {}) {
    // This guards dispatch only; the host must keep in-flight calls bound to the original account.
    function canDispatch() {
      try {
        return isActive() === true;
      } catch {
        return false;
      }
    }

    let cloud;
    let fs;
    let userDataPath;
    try {
      if (!tap || !canDispatch()) return null;
      cloud = tap.getCloudSaveManager?.();
      if (!canDispatch()) return null;
      fs = tap.getFileSystemManager?.();
      userDataPath = tap?.env?.USER_DATA_PATH;
      if (!nonEmptyString(userDataPath) ||
          !['getArchiveList', 'getArchiveData', 'createArchive', 'updateArchive'].every(method => typeof cloud?.[method] === 'function') ||
          !['readFile', 'writeFile'].every(method => typeof fs?.[method] === 'function')) return null;
    } catch {
      return null;
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
      throw new RangeError('timeoutMs must be between 1 and 2147483647 milliseconds');
    }

    function tempPath(kind) {
      pathPrefix ??= `${archiveName}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      return `${userDataPath.replace(/\/+$/, '')}/${pathPrefix}-${kind}-${++sequence}.json`;
    }

    function unlink(filePath) {
      try {
        if (canDispatch()) fs.unlink?.({ filePath, success() {}, fail() {} });
      } catch {
        // Local cleanup must not alter the archive result.
      }
    }

    function call(manager, operation, options, onCallback) {
      return new Promise((resolve, reject) => {
        if (!canDispatch()) {
          reject(archiveError(operation, 'INACTIVE', 'TapTap account context is no longer active'));
          return;
        }
        let settled = false;
        let callbackSeen = false;
        const timer = setTimeout(() => {
          settled = true;
          reject(archiveError(operation, 'TIMEOUT', 'TapTap SDK callback timed out'));
        }, timeoutMs);
        function finish(ok, value) {
          if (callbackSeen) return;
          callbackSeen = true;
          // Even after rejection, only a terminal SDK callback proves it is done with the file.
          onCallback?.(ok, settled);
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (ok) resolve(value);
          else reject(sdkError(operation, value));
        }
        try {
          manager[operation]({ ...options, success: value => finish(true, value), fail: value => finish(false, value) });
        } catch (error) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(sdkError(operation, error));
        }
      });
    }

    async function list() {
      const response = await call(cloud, 'getArchiveList', {});
      const saves = response?.saves;
      if (!Array.isArray(saves) || (response.hasMore != null && response.hasMore !== false)) {
        throw archiveError('getArchiveList', 'INVALID_RESPONSE', 'Expected a complete saves array');
      }
      const entries = [];
      for (const save of saves) {
        if (!nonEmptyString(save?.name)) {
          throw archiveError('getArchiveList', 'INVALID_RESPONSE', 'Missing archive name');
        }
        if (save.name !== archiveName) continue;
        const { uuid, fileId } = save;
        if (!nonEmptyString(uuid) || !nonEmptyString(fileId)) {
          throw archiveError('getArchiveList', 'INVALID_RESPONSE', 'Missing archive UUID or file ID');
        }
        entries.push({ uuid, fileId });
      }
      return entries;
    }

    async function download(entry) {
      const { uuid, fileId } = entry ?? {};
      if (!nonEmptyString(uuid) || !nonEmptyString(fileId)) throw new TypeError('Expected an archive UUID and file ID');
      const targetFilePath = tempPath('download');
      const response = await call(cloud, 'getArchiveData', {
        archiveUUID: uuid, archiveFileId: fileId, targetFilePath
      }, (ok, late) => {
        if (!ok || late) unlink(targetFilePath);
      });
      const filePath = response?.filePath;
      if (!nonEmptyString(filePath)) {
        unlink(targetFilePath);
        throw archiveError('getArchiveData', 'INVALID_RESPONSE', 'Missing downloaded file path');
      }
      const result = await call(fs, 'readFile', { filePath, encoding: 'utf8' }, () => unlink(targetFilePath));
      if (typeof result?.data !== 'string') {
        throw archiveError('readFile', 'INVALID_RESPONSE', 'Expected UTF-8 text');
      }
      return result.data;
    }

    async function upload(entryOrNull, raw, summary = archiveName) {
      const archiveUUID = entryOrNull?.uuid;
      if (entryOrNull !== null && !nonEmptyString(archiveUUID)) throw new TypeError('Expected null or an archive UUID');
      if (typeof raw !== 'string' || !nonEmptyString(summary)) throw new TypeError('Expected raw text and a nonempty summary');
      const archiveFilePath = tempPath('upload');
      const request = { archiveMetaData: { name: archiveName, summary }, archiveFilePath };
      if (entryOrNull !== null) request.archiveUUID = archiveUUID;
      await call(fs, 'writeFile', { filePath: archiveFilePath, data: raw, encoding: 'utf8' }, (ok, late) => {
        if (!ok || late) unlink(archiveFilePath);
      });
      await call(cloud, entryOrNull === null ? 'createArchive' : 'updateArchive', request, () => unlink(archiveFilePath));
    }

    return { list, download, upload };
  }

  return { createAdapter };
})();

if (typeof module === 'object' && module.exports) module.exports = XTZSTapArchive;
