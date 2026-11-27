const WRAPPER_CODE = /^\s*Exit code 5\b/;
const MARKER = /(?:^|\s)EXIT=(-?\d+)\s*$/;

export function sandboxToolFailed(text: string, reported: boolean): boolean {
  if (!reported || !WRAPPER_CODE.test(text)) return reported;
  const marker = MARKER.exec(text);
  return marker ? Number(marker[1]) !== 0 : reported;
}
