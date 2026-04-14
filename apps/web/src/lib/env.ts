function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/g, "");
}

const configuredApiBase = trimTrailingSlash(process.env.NEXT_PUBLIC_API_BASE?.trim() ?? "");

export const env = {
  apiBase: configuredApiBase,
} as const;

export function apiUrl(path: string): string {
  if (!path.startsWith("/")) {
    throw new Error(`API path must start with '/': ${path}`);
  }
  if (!env.apiBase) {
    return path;
  }
  return new URL(path, `${env.apiBase}/`).toString();
}
