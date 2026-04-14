const configuredExecutorAddress = process.env.NEXT_PUBLIC_KEEPER_EXECUTOR_ADDRESS?.trim() ?? "";

export const env = {
  keeperExecutorAddress: configuredExecutorAddress,
} as const;

export function apiUrl(path: string): string {
  if (!path.startsWith("/")) {
    throw new Error(`API path must start with '/': ${path}`);
  }
  return path;
}
