// Phase 0 Security Rules Verification Checklist (Dirty Dozen Test Matrix)
// Designed for @firebase/rules-unit-testing validation against firestore.rules.

export const DIRTY_DOZEN_TESTS = [
  { name: 'Unauthenticated create on indicadores_meta', collection: 'indicadores_meta', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin authenticated update on configuracoes/painel', collection: 'configuracoes', expected: 'PERMISSION_DENIED' },
  { name: 'Unverified email admin spoof', collection: 'indicadores_meta', expected: 'PERMISSION_DENIED' },
  { name: 'Shadow field injection (isVerified: true) on create', collection: 'indicadores_meta', expected: 'PERMISSION_DENIED' },
  { name: 'Author UID spoofing (createdBy != auth.uid)', collection: 'producao_medica', expected: 'PERMISSION_DENIED' },
  { name: 'Client-forged timestamp (updatedAt != request.time)', collection: 'sazonalidades', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized/malformed document ID (>128 chars)', collection: 'alertas_encaminhamentos', expected: 'PERMISSION_DENIED' },
  { name: 'Negative raw count (muito_satisfatorio < 0)', collection: 'ouvidoria', expected: 'PERMISSION_DENIED' },
  { name: 'Malformed date string (not YYYY-MM-DD)', collection: 'producao_especialidades', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized string payload (> maxLength)', collection: 'alertas_encaminhamentos', expected: 'PERMISSION_DENIED' },
  { name: 'Ouvidoria array > 30 items or non-string element', collection: 'ouvidoria', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin list/write on /admins PII collection', collection: 'admins', expected: 'PERMISSION_DENIED' },
] as const;
