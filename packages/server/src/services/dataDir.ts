import { join } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const serverDataDir = join(__dirname, "..", "..", "data");

export function dataPath(fileName: string): string {
  return join(serverDataDir, fileName);
}
