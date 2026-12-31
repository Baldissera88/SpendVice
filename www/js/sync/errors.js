// The one error type of sync. Codes: 'signed-out', 'wrong-passphrase', 'no-remote',
// 'remote-exists', 'offline', 'quota', 'failed', 'damaged' (a file or the meta document can not be
// read), 'newer' (written by a later format).

export class SyncError extends Error {
  constructor(code, message = code, extra = {}) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
    Object.assign(this, extra);
  }
}
