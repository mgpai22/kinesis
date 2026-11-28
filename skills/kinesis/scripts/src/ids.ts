// Chapter id rules, shared by the storyboard loader and every plan command.
export const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
// Ids that would name a file the CLI writes for itself (audit/<mode>/report.json, audio/score-<key>.wav).
export const RESERVED = ['out', 'seg', 'final', 'draft', 'audio', 'failed', 'report'], RESERVED_RE = /^score-[0-9a-f]{16}$/;
// Windows opens these names, with any extension, as devices instead of files.
export const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])\s*(\..*)?$/i;

// Why id cannot name a chapter, or '' when it can. Device names are reported only when `devices` is set.
export function idProblem(id: unknown, devices: boolean): string {
  if (typeof id !== 'string' || !ID.test(id)) return `chapter id ${JSON.stringify(id)} must match ${ID}`;
  if (RESERVED.includes(id) || RESERVED_RE.test(id)) return `chapter id "${id}" is reserved (${RESERVED.join(', ')}, score-<16 hex>)`;
  if (devices && DEVICE.test(id)) return `chapter id "${id}" is a reserved Windows device name (CON, PRN, AUX, NUL, COM0-9, LPT0-9)`;
  return '';
}
