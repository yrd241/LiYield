type StorageLike = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  clear: () => void;
  key: (index: number) => string | null;
  length: number;
};

const noopStorage: StorageLike = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {},
  key: () => null,
  length: 0,
};

function isUsableStorage(value: unknown): value is Pick<StorageLike, "getItem" | "setItem" | "removeItem"> {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.getItem === "function" &&
    typeof candidate.setItem === "function" &&
    typeof candidate.removeItem === "function"
  );
}

// Some Node runtimes expose a broken global `localStorage` when started with
// `--localstorage-file` but without a valid path. Patch it to a harmless noop
// object before wallet libraries initialize during prerender.
try {
  if (!isUsableStorage(globalThis.localStorage)) {
    Object.defineProperty(globalThis, "localStorage", {
      value: noopStorage,
      configurable: true,
      writable: true,
    });
  }
} catch {
  /* ignore */
}

export {};
