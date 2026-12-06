// Tiny app-wide event bus (worlds -> audio/UI without coupling).
const listeners = new Map();
export const events = {
  on(name, fn) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
    return () => listeners.get(name).delete(fn);
  },
  emit(name, ...args) {
    listeners.get(name)?.forEach((fn) => fn(...args));
  },
};
