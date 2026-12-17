import {
  collection,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
  doc,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import { ContratoUnidade } from '../types/dashboard';

export const MAX_CONTRACT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const CHUNK_CHARS = 450_000;
const IDB_NAME = 'upa_contratos_arquivos_idb';
const IDB_STORE = 'arquivos';

export interface StoredContractFileRecord {
  id: string; // `${unitId}::${contratoId}`
  fileName: string;
  mimeType: string;
  size: number;
  parts: string[];
  updatedAt: number;
}

export interface PreparedContractFile {
  fileName: string;
  mimeType: string;
  size: number;
  parts: string[];
}

function sanitizeDocId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `doc_${Date.now()}`;
}

function makeKey(unitId: string, contratoId: string): string {
  return `${sanitizeDocId(unitId)}::${sanitizeDocId(contratoId)}`;
}

function openFilesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível neste navegador.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(IDB_STORE)) {
        database.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Falha ao abrir cache local de arquivos.'));
  });
}

const dirtyFileKeys = new Set<string>();

export async function saveLocalContractFile(
  unitId: string,
  contratoId: string,
  prepared: PreparedContractFile,
  markDirty = false
): Promise<void> {
  const key = makeKey(unitId, contratoId);
  if (markDirty) {
    dirtyFileKeys.add(key);
  }
  try {
    const database = await openFilesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const rec: StoredContractFileRecord = {
        id: key,
        fileName: prepared.fileName,
        mimeType: prepared.mimeType,
        size: prepared.size,
        parts: prepared.parts,
        updatedAt: Date.now(),
      };
      store.put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    database.close();
  } catch {
    // Fallback silencioso se IndexedDB estiver bloqueado (ex.: navegação privada restrita)
  }
}

export async function getLocalContractFile(
  unitId: string,
  contratoId: string
): Promise<StoredContractFileRecord | null> {
  try {
    const database = await openFilesDb();
    const record = await new Promise<StoredContractFileRecord | null>((resolve, reject) => {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(makeKey(unitId, contratoId));
      req.onsuccess = () => resolve((req.result as StoredContractFileRecord) || null);
      req.onerror = () => reject(req.error);
    });
    database.close();
    return record;
  } catch {
    return null;
  }
}

export async function deleteLocalContractFile(
  unitId: string,
  contratoId: string
): Promise<void> {
  try {
    const database = await openFilesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(makeKey(unitId, contratoId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    database.close();
  } catch {
    // Ignore
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

export async function prepareContractFileUpload(file: File): Promise<PreparedContractFile> {
  if (file.size <= 0) {
    throw new Error('O arquivo selecionado está vazio.');
  }
  if (file.size > MAX_CONTRACT_FILE_BYTES) {
    throw new Error('O arquivo excede o limite de 5 MB por contrato.');
  }

  const buffer = await file.arrayBuffer();
  const base64 = arrayBufferToBase64(buffer);
  if (!base64) {
    throw new Error('Não foi possível codificar o arquivo selecionado.');
  }

  const parts: string[] = [];
  for (let i = 0; i < base64.length; i += CHUNK_CHARS) {
    parts.push(base64.slice(i, i + CHUNK_CHARS));
  }

  if (parts.length > 25) {
    throw new Error('O arquivo excede o número máximo de blocos suportado (5 MB).');
  }

  return {
    fileName: file.name.slice(0, 255),
    mimeType: (file.type || 'application/octet-stream').slice(0, 120),
    size: file.size,
    parts,
  };
}

export async function deleteContractFileFromCloud(
  unitId: string,
  contratoId: string
): Promise<void> {
  const safeUnit = sanitizeDocId(unitId);
  const safeContract = sanitizeDocId(contratoId);
  const colPath = `unidades/${safeUnit}/contratos/${safeContract}/arquivo_partes`;

  let snap;
  try {
    const q = query(collection(db, colPath), where('publico', '==', true), limit(50));
    snap = await getDocs(q);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }

  if (!snap || snap.empty) return;
  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.delete(d.ref));
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, colPath);
  }
}

export async function uploadContractFilePartsToCloud(
  unitId: string,
  contratoId: string,
  uid: string,
  parts: string[]
): Promise<void> {
  const safeUnit = sanitizeDocId(unitId);
  const safeContract = sanitizeDocId(contratoId);
  const colPath = `unidades/${safeUnit}/contratos/${safeContract}/arquivo_partes`;

  await deleteContractFileFromCloud(safeUnit, safeContract);

  const batch = writeBatch(db);
  parts.forEach((chunk, index) => {
    const partId = `parte_${index}`;
    const ref = doc(db, colPath, partId);
    batch.set(ref, {
      id: partId,
      ordem: index,
      conteudo: chunk,
      publico: true,
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, colPath);
  }
}

export async function syncPendingLocalContractFilesForUnit(
  unitId: string,
  contratos: ContratoUnidade[],
  uid: string
): Promise<void> {
  for (const c of contratos) {
    if (!c.arquivo_nome || !c.arquivo_partes) continue;
    const key = makeKey(unitId, c.id);
    const local = await getLocalContractFile(unitId, c.id);
    if (local && local.parts.length > 0) {
      const isDirty = dirtyFileKeys.has(key);
      if (isDirty) {
        await uploadContractFilePartsToCloud(unitId, c.id, uid, local.parts);
        dirtyFileKeys.delete(key);
        continue;
      }
      const safeUnit = sanitizeDocId(unitId);
      const safeContract = sanitizeDocId(c.id);
      const colPath = `unidades/${safeUnit}/contratos/${safeContract}/arquivo_partes`;
      const q = query(collection(db, colPath), where('publico', '==', true), limit(30));
      const snap = await getDocs(q);
      if (snap.size !== local.parts.length) {
        await uploadContractFilePartsToCloud(unitId, c.id, uid, local.parts);
      }
    }
  }
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'contrato.pdf';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadContractFile(
  unitId: string,
  contrato: ContratoUnidade
): Promise<void> {
  if (!contrato.arquivo_nome) {
    throw new Error('Este contrato não possui arquivo anexado.');
  }

  const cached = await getLocalContractFile(unitId, contrato.id);
  if (
    cached &&
    cached.parts.length > 0 &&
    (!contrato.arquivo_partes || cached.parts.length === contrato.arquivo_partes)
  ) {
    const blob = base64ToBlob(
      cached.parts.join(''),
      contrato.arquivo_tipo || cached.mimeType
    );
    triggerBlobDownload(blob, contrato.arquivo_nome || cached.fileName);
    return;
  }

  const safeUnit = sanitizeDocId(unitId);
  const safeContract = sanitizeDocId(contrato.id);
  const colPath = `unidades/${safeUnit}/contratos/${safeContract}/arquivo_partes`;

  let snap;
  try {
    const q = query(collection(db, colPath), where('publico', '==', true), limit(50));
    snap = await getDocs(q);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }

  if (!snap || snap.empty) {
    throw new Error(
      'Arquivo ainda não encontrado na nuvem. Se foi cadastrado localmente, publique a base na nuvem.'
    );
  }

  const sortedParts = snap.docs
    .map((d) => d.data() as { ordem: number; conteudo: string })
    .sort((a, b) => a.ordem - b.ordem)
    .map((p) => p.conteudo);

  await saveLocalContractFile(unitId, contrato.id, {
    fileName: contrato.arquivo_nome,
    mimeType: contrato.arquivo_tipo || 'application/octet-stream',
    size: contrato.arquivo_tamanho || 0,
    parts: sortedParts,
  });

  const blob = base64ToBlob(
    sortedParts.join(''),
    contrato.arquivo_tipo || 'application/octet-stream'
  );
  triggerBlobDownload(blob, contrato.arquivo_nome);
}
