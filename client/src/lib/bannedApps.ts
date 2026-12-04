/** Ứng dụng cấm mặc định (quay/chia sẻ màn hình, điều khiển từ xa, chat). */
export const DEFAULT_BANNED_APPS = [
  "obs*",
  "anydesk",
  "teamviewer*",
  "ultraviewer*",
  "discord*",
  "zoom",
  "skype*",
  "telegram",
  "zalo",
  "slack",
  "bandicam*",
  "snippingtool",
  "screenclippinghost",
  "sharex",
  "rustdesk",
  "parsecd",
];

/** Remote-control tools stay banned whatever the exam lists (the server refuses remote sessions too). */
export const ALWAYS_BANNED_APPS = ["anydesk", "teamviewer*", "ultraviewer*", "rustdesk", "parsecd"];

/** The exam's own list decides; an exam without one (or an empty one) uses the defaults. */
export function bannedAppsFor(cfg?: { banned_apps?: string[]; banned_apps_off?: boolean } | null): string[] {
  if (cfg?.banned_apps_off) return [...ALWAYS_BANNED_APPS];
  const own = (Array.isArray(cfg?.banned_apps) ? cfg.banned_apps : [])
    .map((s) => s.trim().toLowerCase().replace(/\.exe$/, ""))
    .filter((s) => s && s !== "*");
  return [...new Set([...(own.length > 0 ? own : DEFAULT_BANNED_APPS), ...ALWAYS_BANNED_APPS])];
}

export function matchesBanned(name: string, list: string[]): boolean {
  const n = name.toLowerCase().replace(/\.exe$/, "");
  return list.some((b) => (b.endsWith("*") ? n.startsWith(b.slice(0, -1)) : n === b));
}
