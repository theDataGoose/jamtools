// Preferences are optional. Saving a collection or a practice range must
// report failure to the caller so that the player knows it didn't stick.
export function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function write(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function readJSON(key, fallback) {
  try { return JSON.parse(read(key)) ?? fallback; } catch { return fallback; }
}

export function loadCollection(key) {
  const data = readJSON(key, []);
  return Array.isArray(data) ? data : [];
}

export function generateId() {
  return globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

export function saveCollection(key, data) {
  if (!write(key, JSON.stringify(data))) {
    throw new Error('Could not save changes. Check browser storage and available space.');
  }
}

export function reportSaveErrors(container) {
  const status = document.createElement('p');
  status.setAttribute('role', 'alert');
  status.className = 'save-error';
  // Only intercept synchronous edits. Network failures are handled by the
  // corresponding async action, keeping unrelated errors visible to devs.
  return action => (...args) => {
    status.hidden = true;
    try { action(...args); }
    catch (err) {
      status.textContent = err.message;
      status.hidden = false;
      container.prepend(status);
      status.scrollIntoView({ block: 'nearest' });
    }
  };
}
