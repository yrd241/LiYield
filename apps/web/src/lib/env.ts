const configuredExecutorAddress = process.env.NEXT_PUBLIC_KEEPER_EXECUTOR_ADDRESS?.trim() ?? "";
const configuredApiBase = process.env.NEXT_PUBLIC_API_BASE?.trim() ?? "";
const forceLocalDemo = process.env.NEXT_PUBLIC_FORCE_LOCAL_DEMO === "true";
const apiBase = configuredApiBase.replace(/\/+$/g, "");

export const env = {
  apiBase,
  forceLocalDemo,
  keeperExecutorAddress: configuredExecutorAddress,
} as const;

export function apiUrl(path: string): string {
  if (!path.startsWith("/")) {
    throw new Error(`API path must start with '/': ${path}`);
  }
  return apiBase ? `${apiBase}${path}` : path;
}
