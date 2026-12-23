import { AudioQualityId, OfflineTrackRecord, Track } from '../types/music';

const DB_NAME = 'spotify_offline_storage_v1';
const DB_VERSION = 1;
const STORE_OFFLINE = 'offline_tracks';
const STORE_LOCAL = 'local_audio';

interface StoredOfflineEntry extends OfflineTrackRecord {
  blob: Blob;
}

interface StoredLocalEntry {
  track: Track;
  blob: Blob;
  addedAt: number;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no está disponible en este navegador.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_OFFLINE)) {
        db.createObjectStore(STORE_OFFLINE, { keyPath: 'trackId' });
      }
      if (!db.objectStoreNames.contains(STORE_LOCAL)) {
        db.createObjectStore(STORE_LOCAL, { keyPath: 'track.id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Error abriendo almacenamiento offline'));
  });
}

export async function saveOfflineTrack(
  trackId: string,
  blob: Blob,
  quality: AudioQualityId,
  mimeType = 'audio/wav'
): Promise<OfflineTrackRecord> {
  const db = await openDB();
  const entry: StoredOfflineEntry = {
    trackId,
    quality,
    sizeBytes: blob.size,
    mimeType,
    downloadedAt: Date.now(),
    blob,
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OFFLINE, 'readwrite');
    tx.objectStore(STORE_OFFLINE).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('No se pudo guardar la descarga'));
  });
  db.close();
  return {
    trackId: entry.trackId,
    quality: entry.quality,
    sizeBytes: entry.sizeBytes,
    mimeType: entry.mimeType,
    downloadedAt: entry.downloadedAt,
  };
}

export async function getOfflineTrackBlob(trackId: string): Promise<Blob | null> {
  const db = await openDB();
  const entry = await new Promise<StoredOfflineEntry | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_OFFLINE, 'readonly');
    const req = tx.objectStore(STORE_OFFLINE).get(trackId);
    req.onsuccess = () => resolve(req.result as StoredOfflineEntry | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return entry?.blob ?? null;
}

export async function getAllOfflineMeta(): Promise<OfflineTrackRecord[]> {
  try {
    const db = await openDB();
    const list = await new Promise<OfflineTrackRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_OFFLINE, 'readonly');
      const req = tx.objectStore(STORE_OFFLINE).getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredOfflineEntry[]) || [];
        resolve(
          items.map(({ trackId, quality, sizeBytes, mimeType, downloadedAt }) => ({
            trackId,
            quality,
            sizeBytes,
            mimeType,
            downloadedAt,
          }))
        );
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list;
  } catch {
    return [];
  }
}

export async function deleteOfflineTrack(trackId: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OFFLINE, 'readwrite');
    tx.objectStore(STORE_OFFLINE).delete(trackId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function clearAllOfflineTracks(): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OFFLINE, 'readwrite');
    tx.objectStore(STORE_OFFLINE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function saveLocalAudioTrack(track: Track, blob: Blob): Promise<void> {
  const db = await openDB();
  const entry: StoredLocalEntry = {
    track,
    blob,
    addedAt: Date.now(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_LOCAL, 'readwrite');
    tx.objectStore(STORE_LOCAL).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getAllLocalAudioTracks(): Promise<Track[]> {
  try {
    const db = await openDB();
    const list = await new Promise<Track[]>((resolve, reject) => {
      const tx = db.transaction(STORE_LOCAL, 'readonly');
      const req = tx.objectStore(STORE_LOCAL).getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredLocalEntry[]) || [];
        resolve(items.map((item) => item.track));
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list;
  } catch {
    return [];
  }
}

export async function getLocalAudioBlob(trackId: string): Promise<Blob | null> {
  const db = await openDB();
  const entry = await new Promise<StoredLocalEntry | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_LOCAL, 'readonly');
    const req = tx.objectStore(STORE_LOCAL).get(trackId);
    req.onsuccess = () => resolve(req.result as StoredLocalEntry | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return entry?.blob ?? null;
}

export async function deleteLocalAudioTrack(trackId: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_LOCAL, 'readwrite');
    tx.objectStore(STORE_LOCAL).delete(trackId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getStorageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      return { usage: est.usage ?? 0, quota: est.quota ?? 0 };
    }
  } catch {
    // ignore
  }
  return null;
}
