import { watch } from "chokidar";
import type { Vault } from "../core/vault.js";
import type { VaultEvent } from "../shared/schemas.js";

export type WatcherListener = (event: VaultEvent) => void;

export type Watcher = {
  onChange(listener: WatcherListener): () => void;
  emit(event: VaultEvent): void;
  close(): Promise<void>;
};

export type CreateWatcherOptions = {
  debounceMs?: number;
  enableFsWatch?: boolean;
};

export function createWatcher(vault: Vault, options?: CreateWatcherOptions): Watcher {
  const listeners = new Set<WatcherListener>();
  const debounceMs = options?.debounceMs ?? 120;
  const enableFsWatch = options?.enableFsWatch ?? true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function emit(event: VaultEvent): void {
    for (const listener of listeners) {
      listener(event);
    }
  }

  const fsWatcher = enableFsWatch
    ? watch(vault.dir, {
        ignored: (filePath: string) =>
          filePath.includes("/.meta/index.db") || filePath.includes("\\.meta\\index.db"),
        ignoreInitial: true,
        persistent: false,
      })
    : null;

  if (fsWatcher) {
    const scheduleReconcile = () => {
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = null;
        const { changed } = vault.reconcile();
        if (changed) {
          emit({ type: "vault:reconciled" });
        }
      }, debounceMs);
    };

    fsWatcher.on("add", scheduleReconcile);
    fsWatcher.on("change", scheduleReconcile);
    fsWatcher.on("unlink", scheduleReconcile);
    fsWatcher.on("addDir", scheduleReconcile);
    fsWatcher.on("unlinkDir", scheduleReconcile);
  }

  return {
    onChange(listener: WatcherListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit,
    async close(): Promise<void> {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (fsWatcher) {
        await fsWatcher.close();
      }
      listeners.clear();
    },
  };
}
