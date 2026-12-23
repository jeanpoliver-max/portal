import {
  clearGoogleDriveAccessToken,
  getGoogleDriveAccessToken,
} from '../firebase';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const ROOT_FOLDER_NAME = 'Hêmera Gestão - Comprovantes';

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Sessão do Google Drive expirada. Conecte novamente ao Google Drive.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

function requireToken(): string {
  const token = getGoogleDriveAccessToken();
  if (!token) {
    throw new DriveAuthExpiredError('Conecte sua conta Google Drive antes de enviar comprovantes.');
  }
  return token;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function sanitizeFolderSegment(raw: string, fallback: string): string {
  const clean = (raw || '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return clean || fallback;
}

async function driveFetch(url: string, init: RequestInit): Promise<Response> {
  const token = requireToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(url, { ...init, headers });
  if (response.status === 401) {
    clearGoogleDriveAccessToken();
    throw new DriveAuthExpiredError();
  }
  return response;
}

async function findOrCreateFolder(name: string, parentId?: string): Promise<string> {
  const safeName = sanitizeFolderSegment(name, 'Pasta');
  const queryParts = [
    `mimeType='${FOLDER_MIME}'`,
    `name='${escapeDriveQueryValue(safeName)}'`,
    'trashed=false',
  ];
  if (parentId) {
    queryParts.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
  }

  const searchUrl = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(
    queryParts.join(' and ')
  )}&fields=files(id,name)&pageSize=1`;

  const searchRes = await driveFetch(searchUrl, { method: 'GET' });
  if (!searchRes.ok) {
    const errText = await searchRes.text().catch(() => '');
    throw new Error(`Falha ao consultar pasta no Google Drive (${searchRes.status}): ${errText}`);
  }
  const searchData = (await searchRes.json()) as { files?: { id: string; name: string }[] };
  if (searchData.files && searchData.files.length > 0 && searchData.files[0].id) {
    return searchData.files[0].id;
  }

  const metadata: Record<string, unknown> = {
    name: safeName,
    mimeType: FOLDER_MIME,
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const createRes = await driveFetch(`${DRIVE_API_BASE}/files?fields=id,name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`Falha ao criar pasta "${safeName}" no Google Drive (${createRes.status}): ${errText}`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function ensureReimbursementDriveFolder(params: {
  institutionName: string;
  unitName: string;
  numeroFormatado: string;
  competencia: string;
  existingFolderId?: string | null;
}): Promise<{ folderId: string; folderUrl: string }> {
  if (params.existingFolderId) {
    const checkRes = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(params.existingFolderId)}?fields=id,trashed`,
      { method: 'GET' }
    );
    if (checkRes.ok) {
      const info = (await checkRes.json()) as { id?: string; trashed?: boolean };
      if (info.id && !info.trashed) {
        return {
          folderId: info.id,
          folderUrl: `https://drive.google.com/drive/folders/${info.id}`,
        };
      }
    }
  }

  const rootId = await findOrCreateFolder(ROOT_FOLDER_NAME);
  const instId = await findOrCreateFolder(params.institutionName || 'Instituição', rootId);
  const unitId = await findOrCreateFolder(params.unitName || 'Unidade', instId);
  const reqFolderName = `Reembolso Nº ${params.numeroFormatado || '001'} (${params.competencia})`;
  const reqFolderId = await findOrCreateFolder(reqFolderName, unitId);

  return {
    folderId: reqFolderId,
    folderUrl: `https://drive.google.com/drive/folders/${reqFolderId}`,
  };
}

export async function uploadReceiptToGoogleDrive(params: {
  file: File;
  folderId: string;
  docTipo?: string;
  descricaoItem?: string;
}): Promise<{
  drive_file_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  web_view_link: string;
}> {
  const MAX_DRIVE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
  if (params.file.size > MAX_DRIVE_FILE_BYTES) {
    throw new Error('Arquivo excede o limite de 25 MB por comprovante.');
  }

  const prefixParts: string[] = [];
  if (params.docTipo?.trim()) prefixParts.push(params.docTipo.trim().toUpperCase());
  if (params.descricaoItem?.trim()) {
    prefixParts.push(sanitizeFolderSegment(params.descricaoItem.trim(), '').slice(0, 40));
  }
  const finalName =
    prefixParts.length > 0
      ? `${prefixParts.join(' - ')} - ${params.file.name}`.slice(0, 220)
      : params.file.name.slice(0, 220);

  const metadata = {
    name: finalName,
    parents: [params.folderId],
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' })
  );
  form.append('file', params.file);

  const uploadUrl = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink`;
  const res = await driveFetch(uploadUrl, {
    method: 'POST',
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Falha ao enviar comprovante para o Google Drive (${res.status}): ${errText}`);
  }

  const uploaded = (await res.json()) as {
    id: string;
    name: string;
    mimeType?: string;
    size?: string;
    webViewLink?: string;
  };

  return {
    drive_file_id: uploaded.id,
    file_name: uploaded.name || finalName,
    mime_type: uploaded.mimeType || params.file.type || 'application/octet-stream',
    file_size: Number(uploaded.size) || params.file.size || 0,
    web_view_link:
      uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
  };
}

export async function deleteReceiptFromGoogleDrive(driveFileId: string): Promise<void> {
  if (!driveFileId) return;
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}`,
    { method: 'DELETE' }
  );
  if (!res.ok && res.status !== 404) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Não foi possível excluir o arquivo no Google Drive (${res.status}): ${errText}`);
  }
}

export const deleteFileFromGoogleDrive = deleteReceiptFromGoogleDrive;

// --- Ofícios, Propostas, Orçamentos e Protocolos da Unidade no Google Drive ---

const UNIT_DOCS_ROOT_FOLDER_NAME = 'Hêmera Gestão - Ofícios e Protocolos';
const SAFE_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{10,180}$/;

export function extractGoogleDriveFileId(input?: string | null): string | null {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (SAFE_DRIVE_ID_RE.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' || (host !== 'drive.google.com' && host !== 'docs.google.com')) {
      return null;
    }
    const pathMatch = parsed.pathname.match(/\/(?:file|document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]{10,180})/);
    if (pathMatch && pathMatch[1]) return pathMatch[1];
    const queryId = parsed.searchParams.get('id');
    if (queryId && SAFE_DRIVE_ID_RE.test(queryId)) return queryId;
    return null;
  } catch {
    return null;
  }
}

export function buildDrivePreviewUrl(fileId?: string | null): string | null {
  const safeId = extractGoogleDriveFileId(fileId);
  if (!safeId) return null;
  return `https://drive.google.com/file/d/${encodeURIComponent(safeId)}/preview`;
}

export function buildDriveDownloadUrl(fileId?: string | null): string | null {
  const safeId = extractGoogleDriveFileId(fileId);
  if (!safeId) return null;
  return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(safeId)}`;
}

export function buildDriveViewUrl(fileId?: string | null): string | null {
  const safeId = extractGoogleDriveFileId(fileId);
  if (!safeId) return null;
  return `https://drive.google.com/file/d/${encodeURIComponent(safeId)}/view`;
}

export async function ensureUnitDocumentsDriveFolder(params: {
  gestoraName: string;
  unitName: string;
  existingFolderId?: string | null;
}): Promise<{ folderId: string; folderUrl: string }> {
  if (params.existingFolderId) {
    const checkRes = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(params.existingFolderId)}?fields=id,trashed`,
      { method: 'GET' }
    );
    if (checkRes.ok) {
      const info = (await checkRes.json()) as { id?: string; trashed?: boolean };
      if (info.id && !info.trashed) {
        return {
          folderId: info.id,
          folderUrl: `https://drive.google.com/drive/folders/${info.id}`,
        };
      }
    }
  }

  const rootId = await findOrCreateFolder(UNIT_DOCS_ROOT_FOLDER_NAME);
  const gestoraId = await findOrCreateFolder(params.gestoraName || 'Instituição', rootId);
  const unitFolderId = await findOrCreateFolder(params.unitName || 'Unidade', gestoraId);

  return {
    folderId: unitFolderId,
    folderUrl: `https://drive.google.com/drive/folders/${unitFolderId}`,
  };
}

export async function shareDriveFileReadOnly(driveFileId: string): Promise<boolean> {
  if (!SAFE_DRIVE_ID_RE.test(driveFileId)) return false;
  try {
    const res = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}/permissions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'reader', type: 'anyone' }),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function uploadUnitDocumentToGoogleDrive(params: {
  file: File;
  folderId: string;
  prefix?: string;
  shareByLink?: boolean;
}): Promise<{
  drive_file_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  web_view_link: string;
  shared_by_link: boolean;
}> {
  const MAX_DOC_DRIVE_BYTES = 50 * 1024 * 1024; // 50 MB
  if (params.file.size <= 0 || params.file.size > MAX_DOC_DRIVE_BYTES) {
    throw new Error('Arquivo inválido ou acima do limite de 50 MB para envio ao Google Drive.');
  }

  const safePrefix = params.prefix
    ? sanitizeFolderSegment(params.prefix, '').slice(0, 70)
    : '';
  const finalName = safePrefix
    ? `${safePrefix} - ${params.file.name}`.slice(0, 240)
    : params.file.name.slice(0, 240);

  const metadata = {
    name: finalName,
    parents: [params.folderId],
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' })
  );
  form.append('file', params.file);

  const uploadUrl = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink`;
  const res = await driveFetch(uploadUrl, {
    method: 'POST',
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Falha ao enviar documento para o Google Drive (${res.status}): ${errText}`);
  }

  const uploaded = (await res.json()) as {
    id: string;
    name: string;
    mimeType?: string;
    size?: string;
    webViewLink?: string;
  };

  let sharedByLink = false;
  if (params.shareByLink !== false && uploaded.id) {
    sharedByLink = await shareDriveFileReadOnly(uploaded.id);
  }

  return {
    drive_file_id: uploaded.id,
    file_name: uploaded.name || finalName,
    mime_type: uploaded.mimeType || params.file.type || 'application/octet-stream',
    file_size: Number(uploaded.size) || params.file.size || 0,
    web_view_link:
      uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    shared_by_link: sharedByLink,
  };
}

