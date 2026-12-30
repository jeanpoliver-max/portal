import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  deleteObject,
  getBlob,
  getDownloadURL,
  ref,
  uploadBytes,
} from 'firebase/storage';
import { db, storage } from '../firebase';
import { InstitutionFileAttachment } from '../types/dashboard';

export type InstitutionStorageFolder =
  | 'docs'
  | 'cnds'
  | 'municipalities'
  | 'contracts'
  | 'official_letters';

export type InstitutionFirestoreSubcollection =
  | 'documents'
  | 'cnds'
  | 'municipalities'
  | 'contracts'
  | 'official_letters';

const MAX_STORAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_FIRESTORE_FALLBACK_BYTES = 5 * 1024 * 1024; // 5 MB
const CHUNK_SIZE_CHARS = 550_000;

const ALLOWED_EXTENSIONS = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png'];

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png',
]);

export function sanitizeFileName(rawName: string): string {
  const cleaned = rawName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  return cleaned || 'documento.pdf';
}

export function validateInstitutionFile(file: File): string | null {
  if (file.size === 0) {
    return 'O arquivo selecionado está vazio.';
  }
  if (file.size > MAX_STORAGE_BYTES) {
    return 'O arquivo excede o limite máximo permitido de 10 MB.';
  }
  const lower = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
  const hasAllowedMime = !file.type || ALLOWED_MIME_TYPES.has(file.type);
  if (!hasAllowedExt && !hasAllowedMime) {
    return 'Formato não suportado. Envie arquivos PDF, DOCX, DOC, JPG ou PNG.';
  }
  return null;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Falha ao ler arquivo para anexo.'));
    reader.readAsDataURL(file);
  });
}

function base64ToBlob(base64: string, contentType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: contentType || 'application/octet-stream' });
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function buildInstitutionStoragePath(
  institutionId: string,
  folder: InstitutionStorageFolder,
  docId: string,
  fileName: string,
  prefix = ''
): string {
  const safeName = sanitizeFileName(fileName);
  const p = prefix ? `${prefix}_` : '';
  return `institutions/${institutionId}/${folder}/${docId}/${p}${safeName}`;
}

export interface UploadInstitutionFileParams {
  institutionId: string;
  folder: InstitutionStorageFolder;
  subcollection: InstitutionFirestoreSubcollection;
  docId: string;
  file: File;
  actorUid: string;
  partSubcollection?: 'arquivo_partes' | 'proof_partes';
  filePrefix?: string;
  skipCleanup?: boolean;
}

export async function uploadInstitutionAttachment(
  params: UploadInstitutionFileParams
): Promise<InstitutionFileAttachment> {
  const validationError = validateInstitutionFile(params.file);
  if (validationError) {
    throw new Error(validationError);
  }

  const safeName = sanitizeFileName(params.file.name);
  const storagePath = buildInstitutionStoragePath(
    params.institutionId,
    params.folder,
    params.docId,
    safeName,
    params.filePrefix
  );

  // 1) Tenta Firebase Storage no caminho isolado institutions/{institutionId}/...
  try {
    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, params.file, {
      contentType: params.file.type || 'application/octet-stream',
      customMetadata: {
        institution_id: params.institutionId,
        uploaded_by: params.actorUid,
      },
    });
    return {
      file_name: safeName,
      file_type: params.file.type || 'application/octet-stream',
      file_size: params.file.size,
      storage_path: storagePath,
      storage_mode: 'storage',
      file_parts: 0,
    };
  } catch (storageErr) {
    // Fallback resiliente para subcoleção isolada do Firestore caso Storage não esteja liberado ainda no Console
    console.warn(
      'Firebase Storage indisponível ou regras pendentes; usando fallback isolado no Firestore.',
      storageErr
    );
    if (params.file.size > MAX_FIRESTORE_FALLBACK_BYTES) {
      throw new Error(
        'O Storage ainda não está habilitado para arquivos acima de 5 MB. Publique o arquivo storage.rules no Firebase Console ou envie um arquivo menor que 5 MB.'
      );
    }

    const base64 = await readFileAsBase64(params.file);
    const totalParts = Math.max(1, Math.ceil(base64.length / CHUNK_SIZE_CHARS));
    const partColName = params.partSubcollection || 'arquivo_partes';
    const partsCol = collection(
      db,
      'institutions',
      params.institutionId,
      params.subcollection,
      params.docId,
      partColName
    );

    // Limpa partes anteriores se houver (com filtro por ordem para cumprir as regras de listagem do Firestore)
    const batch = writeBatch(db);
    if (!params.skipCleanup) {
      try {
        const oldParts = await getDocs(query(partsCol, where('ordem', '>=', 1), limit(30)));
        oldParts.docs.forEach((d) => batch.delete(d.ref));
      } catch (cleanupErr) {
        console.warn('Não foi possível limpar partes anteriores do anexo; prosseguindo com gravação.', cleanupErr);
      }
    }

    for (let i = 0; i < totalParts; i += 1) {
      const partId = `parte_${String(i + 1).padStart(3, '0')}`;
      const chunk = base64.slice(i * CHUNK_SIZE_CHARS, (i + 1) * CHUNK_SIZE_CHARS);
      batch.set(doc(partsCol, partId), {
        id: partId,
        ordem: i + 1,
        conteudo: chunk,
        createdBy: params.actorUid,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();

    return {
      file_name: safeName,
      file_type: params.file.type || 'application/octet-stream',
      file_size: params.file.size,
      storage_path: storagePath,
      storage_mode: 'firestore',
      file_parts: totalParts,
    };
  }
}

export async function fetchInstitutionAttachmentBlob(params: {
  institutionId: string;
  subcollection: InstitutionFirestoreSubcollection;
  docId: string;
  attachment: InstitutionFileAttachment;
  partSubcollection?: 'arquivo_partes' | 'proof_partes';
}): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const { attachment } = params;
  const fileName = attachment.file_name || 'documento.pdf';
  const mimeType = attachment.file_type || 'application/pdf';

  if (attachment.storage_mode === 'storage' && attachment.storage_path) {
    const storageRef = ref(storage, attachment.storage_path);
    const blob = await getBlob(storageRef);
    return { blob, fileName, mimeType: blob.type || mimeType };
  }

  // Fallback: ler partes Base64 isoladas do Firestore
  const partColName = params.partSubcollection || 'arquivo_partes';
  const partsRef = collection(
    db,
    'institutions',
    params.institutionId,
    params.subcollection,
    params.docId,
    partColName
  );
  const snap = await getDocs(query(partsRef, where('ordem', '>=', 1), orderBy('ordem', 'asc'), limit(30)));
  if (snap.empty) {
    throw new Error('Nenhum conteúdo de arquivo encontrado para este registro.');
  }
  const base64 = snap.docs.map((d) => String(d.data().conteudo || '')).join('');
  return { blob: base64ToBlob(base64, mimeType), fileName, mimeType };
}

export async function downloadInstitutionAttachment(params: {
  institutionId: string;
  subcollection: InstitutionFirestoreSubcollection;
  docId: string;
  attachment: InstitutionFileAttachment;
  partSubcollection?: 'arquivo_partes' | 'proof_partes';
  openInNewTab?: boolean;
}): Promise<void> {
  const { attachment } = params;
  const fileName = attachment.file_name || 'documento.pdf';

  if (attachment.storage_mode === 'storage' && attachment.storage_path) {
    try {
      const result = await fetchInstitutionAttachmentBlob(params);
      triggerBrowserDownload(result.blob, result.fileName);
      return;
    } catch {
      const url = await getDownloadURL(ref(storage, attachment.storage_path));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return;
    }
  }

  const result = await fetchInstitutionAttachmentBlob(params);
  triggerBrowserDownload(result.blob, result.fileName);
}

export async function deleteInstitutionAttachment(params: {
  institutionId: string;
  subcollection: InstitutionFirestoreSubcollection;
  docId: string;
  attachment: InstitutionFileAttachment;
  partSubcollection?: 'arquivo_partes' | 'proof_partes';
}): Promise<void> {
  const { attachment } = params;
  if (attachment.storage_mode === 'storage' && attachment.storage_path) {
    try {
      await deleteObject(ref(storage, attachment.storage_path));
    } catch {
      // Arquivo já removido ou storage indisponível
    }
  }

  const partColName = params.partSubcollection || 'arquivo_partes';
  try {
    const partsRef = collection(
      db,
      'institutions',
      params.institutionId,
      params.subcollection,
      params.docId,
      partColName
    );
    const snap = await getDocs(query(partsRef, where('ordem', '>=', 1), limit(30)));
    for (const d of snap.docs) {
      await deleteDoc(d.ref);
    }
  } catch {
    // Subcoleção vazia ou já removida
  }
}
