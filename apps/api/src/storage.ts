export interface StoredFile {
  readonly data: Uint8Array;
  readonly contentType: string;
}

/**
 * Ports-and-adapters boundary around attachment bytes (section 9.1: "Fichiers
 * — volume disque local, derrière une interface Storage"). Keeps the routes
 * — and their tests — independent of where the bytes actually live.
 */
export interface Storage {
  put(key: string, file: StoredFile): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
  delete(key: string): Promise<void>;
}
