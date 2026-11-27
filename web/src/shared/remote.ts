const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

// The server refuses these changes from a phone or any host it did not start on; this only keeps the form from offering them.
export const isRemoteDevice = (): boolean => !LOCAL.has(window.location.hostname);
