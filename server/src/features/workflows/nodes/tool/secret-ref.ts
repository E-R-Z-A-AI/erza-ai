export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// The one spelling of a secret reference; a "{{secret." that does not match it could never resolve, so it is refused.
export const SECRET_REF = /\{\{\s*secret\.([A-Za-z_][A-Za-z0-9_]{0,63})\s*\}\}/g;
