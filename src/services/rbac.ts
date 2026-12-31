import { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { BOOTSTRAPPED_ADMIN_EMAIL, db, signOutAdmin } from '../firebase';
import {
  InstitutionPermissions,
  PortalInvite,
  PortalRole,
  PortalUser,
  PortalUserStatus,
  UnitPermissionFlags,
  UnitPermissionsMap,
} from '../types/dashboard';
import {
  LGPD_CURRENT_VERSION,
  firestoreTimestampToIso,
  recordAuditEvent,
} from './auditLogs';

export const EMPTY_UNIT_FLAGS: UnitPermissionFlags = {
  can_view: false,
  can_create_edit_goals: false,
  can_manage_contracts: false,
  can_download: false,
  can_upload: false,
  can_delete: false,
};

export const READ_ONLY_UNIT_FLAGS: UnitPermissionFlags = {
  can_view: true,
  can_create_edit_goals: false,
  can_manage_contracts: false,
  can_download: false,
  can_upload: false,
  can_delete: false,
};

export const FULL_OPERATIONAL_FLAGS: UnitPermissionFlags = {
  can_view: true,
  can_create_edit_goals: true,
  can_manage_contracts: true,
  can_download: true,
  can_upload: true,
  can_delete: true,
};

export const EMPTY_INSTITUTION_PERMISSIONS: InstitutionPermissions = {
  can_view: false,
  can_manage_institutions: false,
  can_manage_documents: false,
  can_manage_cnds: false,
  can_manage_municipalities: false,
  can_manage_contracts: false,
  can_manage_letters: false,
  can_upload: false,
  can_download: false,
  can_delete: false,
};

export const READ_ONLY_INSTITUTION_PERMISSIONS: InstitutionPermissions = {
  can_view: true,
  can_manage_institutions: false,
  can_manage_documents: false,
  can_manage_cnds: false,
  can_manage_municipalities: false,
  can_manage_contracts: false,
  can_manage_letters: false,
  can_upload: false,
  can_download: true,
  can_delete: false,
};

export const FULL_INSTITUTION_PERMISSIONS: InstitutionPermissions = {
  can_view: true,
  can_manage_institutions: true,
  can_manage_documents: true,
  can_manage_cnds: true,
  can_manage_municipalities: true,
  can_manage_contracts: true,
  can_manage_letters: true,
  can_upload: true,
  can_download: true,
  can_delete: true,
};

export const ROLE_LABELS: Record<PortalRole, string> = {
  master_admin: 'Master Admin',
  delegated_manager: 'Gestor Delegado',
  operator: 'Operador de Projeto',
  viewer: 'Somente Leitura',
};

export function emailToInviteId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .slice(0, 120);
}

export function normalizeFlags(raw?: Partial<UnitPermissionFlags> | null): UnitPermissionFlags {
  return {
    can_view: Boolean(raw?.can_view),
    can_create_edit_goals: Boolean(raw?.can_create_edit_goals),
    can_manage_contracts: Boolean(raw?.can_manage_contracts),
    can_download: Boolean(raw?.can_download),
    can_upload: Boolean(raw?.can_upload),
    can_delete: Boolean(raw?.can_delete),
  };
}

export function normalizeUnitPermissionsMap(raw: unknown): UnitPermissionsMap {
  if (!raw || typeof raw !== 'object') return {};
  const result: UnitPermissionsMap = {};
  Object.entries(raw as Record<string, unknown>).forEach(([key, val]) => {
    const cleanKey = key === '*' ? '*' : key.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
    if (!cleanKey || !val || typeof val !== 'object') return;
    result[cleanKey] = normalizeFlags(val as Partial<UnitPermissionFlags>);
  });
  return result;
}

export function normalizeAllowedInstitutions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  raw.forEach((item) => {
    if (typeof item !== 'string') return;
    const clean = item === '*' ? '*' : item.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    if (out.length < 50) out.push(clean);
  });
  return out;
}

export function normalizeInstitutionPermissions(raw: unknown): InstitutionPermissions {
  if (!raw || typeof raw !== 'object') {
    return { ...EMPTY_INSTITUTION_PERMISSIONS };
  }
  const r = raw as Partial<InstitutionPermissions>;
  return {
    can_view: Boolean(r.can_view),
    can_manage_institutions: Boolean(r.can_manage_institutions),
    can_manage_documents: Boolean(r.can_manage_documents),
    can_manage_cnds: Boolean(r.can_manage_cnds),
    can_manage_municipalities: Boolean(r.can_manage_municipalities),
    can_manage_contracts: Boolean(r.can_manage_contracts),
    can_manage_letters: Boolean(r.can_manage_letters),
    can_upload: Boolean(r.can_upload),
    can_download: Boolean(r.can_download),
    can_delete: Boolean(r.can_delete),
  };
}

function hydratePortalUser(uid: string, raw: Record<string, unknown>): PortalUser {
  return {
    uid: String(raw.uid || uid),
    email: String(raw.email || '').toLowerCase(),
    nome: String(raw.nome || 'Usuário'),
    cargo: String(raw.cargo || ''),
    empresa: String(raw.empresa || ''),
    setor_unidade: String(raw.setor_unidade || ''),
    role: (['master_admin', 'delegated_manager', 'operator', 'viewer'].includes(String(raw.role))
      ? raw.role
      : 'viewer') as PortalRole,
    status: raw.status === 'inativo' ? 'inativo' : 'ativo',
    can_register_users: Boolean(raw.can_register_users),
    unit_permissions: normalizeUnitPermissionsMap(raw.unit_permissions),
    allowed_institutions: normalizeAllowedInstitutions(raw.allowed_institutions),
    institution_permissions: normalizeInstitutionPermissions(raw.institution_permissions),
    access_expires_at: firestoreTimestampToIso(raw.access_expires_at),
    must_change_password: Boolean(raw.must_change_password),
    created_at: firestoreTimestampToIso(raw.created_at) || new Date().toISOString(),
    created_by_uid: String(raw.created_by_uid || uid),
    created_by_nome: String(raw.created_by_nome || 'Sistema'),
    inactivated_at: firestoreTimestampToIso(raw.inactivated_at),
    inactivated_by_uid: raw.inactivated_by_uid ? String(raw.inactivated_by_uid) : null,
    inactivated_by_nome: raw.inactivated_by_nome ? String(raw.inactivated_by_nome) : null,
    lgpd_accepted_at: firestoreTimestampToIso(raw.lgpd_accepted_at),
    lgpd_version: raw.lgpd_version ? String(raw.lgpd_version) : null,
    last_login_at: firestoreTimestampToIso(raw.last_login_at),
    updated_at: firestoreTimestampToIso(raw.updated_at) || new Date().toISOString(),
  };
}

function hydratePortalInvite(id: string, raw: Record<string, unknown>): PortalInvite {
  return {
    id: String(raw.id || id),
    email: String(raw.email || '').toLowerCase(),
    nome: String(raw.nome || 'Pré-cadastro'),
    cargo: String(raw.cargo || ''),
    empresa: String(raw.empresa || ''),
    setor_unidade: String(raw.setor_unidade || ''),
    role: (['master_admin', 'delegated_manager', 'operator', 'viewer'].includes(String(raw.role))
      ? raw.role
      : 'viewer') as PortalRole,
    status: raw.status === 'inativo' ? 'inativo' : 'ativo',
    can_register_users: Boolean(raw.can_register_users),
    unit_permissions: normalizeUnitPermissionsMap(raw.unit_permissions),
    allowed_institutions: normalizeAllowedInstitutions(raw.allowed_institutions),
    institution_permissions: normalizeInstitutionPermissions(raw.institution_permissions),
    access_expires_at: firestoreTimestampToIso(raw.access_expires_at),
    must_change_password: Boolean(raw.must_change_password),
    created_at: firestoreTimestampToIso(raw.created_at) || new Date().toISOString(),
    created_by_uid: String(raw.created_by_uid || ''),
    created_by_nome: String(raw.created_by_nome || 'Master Admin'),
  };
}

export function isAccessExpired(user: Pick<PortalUser, 'access_expires_at'> | null | undefined): boolean {
  if (!user || !user.access_expires_at) return false;
  const ms = new Date(user.access_expires_at).getTime();
  if (Number.isNaN(ms)) return true;
  return ms <= Date.now();
}

export function isPortalUserActiveAndValid(user: PortalUser | null | undefined): boolean {
  if (!user) return false;
  if (user.status !== 'ativo') return false;
  if (isAccessExpired(user)) return false;
  return true;
}

export function getEffectiveUnitPermissions(
  user: PortalUser | null | undefined,
  unitId: string
): UnitPermissionFlags {
  if (!user || !isPortalUserActiveAndValid(user)) {
    return { ...EMPTY_UNIT_FLAGS };
  }
  if (user.role === 'master_admin') {
    return { ...FULL_OPERATIONAL_FLAGS };
  }
  const exact = user.unit_permissions[unitId];
  const wildcard = user.unit_permissions['*'];
  return {
    can_view: Boolean(exact?.can_view || wildcard?.can_view),
    can_create_edit_goals: Boolean(
      exact?.can_create_edit_goals || wildcard?.can_create_edit_goals
    ),
    can_manage_contracts: Boolean(
      exact?.can_manage_contracts || wildcard?.can_manage_contracts
    ),
    can_download: Boolean(exact?.can_download || wildcard?.can_download),
    can_upload: Boolean(exact?.can_upload || wildcard?.can_upload),
    can_delete: Boolean(exact?.can_delete || wildcard?.can_delete),
  };
}

export function canUserAccessAnyUnitWildcard(user: PortalUser | null | undefined): boolean {
  if (!user || !isPortalUserActiveAndValid(user)) return false;
  if (user.role === 'master_admin') return true;
  return Boolean(user.unit_permissions['*']?.can_view);
}

export function getPermittedViewUnitIds(user: PortalUser | null | undefined): string[] {
  if (!user || !isPortalUserActiveAndValid(user)) return [];
  if (user.role === 'master_admin') return ['*'];
  return Object.entries(user.unit_permissions)
    .filter(([, flags]) => flags.can_view)
    .map(([unitId]) => unitId);
}

export function canUserOpenAdminArea(
  user: PortalUser | null | undefined,
  unitId?: string
): boolean {
  if (!user || !isPortalUserActiveAndValid(user)) return false;
  if (user.role === 'master_admin') return true;
  if (unitId) {
    const f = getEffectiveUnitPermissions(user, unitId);
    return (
      f.can_create_edit_goals ||
      f.can_manage_contracts ||
      f.can_upload ||
      f.can_delete
    );
  }
  return Object.values(user.unit_permissions).some(
    (f) => f.can_create_edit_goals || f.can_manage_contracts || f.can_upload || f.can_delete
  );
}

export function canUserAccessActivityReports(
  user: PortalUser | null | undefined,
  unitId?: string | null
): boolean {
  if (!user || !isPortalUserActiveAndValid(user)) return false;
  if (user.role === 'master_admin') return true;
  if (!unitId) return false;
  const f = getEffectiveUnitPermissions(user, unitId);
  return Boolean(f.can_view && f.can_create_edit_goals);
}

export function canUserAccessInstitutions(user: PortalUser | null | undefined): boolean {
  if (!user || !isPortalUserActiveAndValid(user)) return false;
  if (user.role === 'master_admin') return true;
  const allowed = user.allowed_institutions || [];
  const perms = user.institution_permissions;
  return allowed.length > 0 && Boolean(perms?.can_view);
}

export function canUserAccessLicitacoes(user: PortalUser | null | undefined): boolean {
  if (!user || !isPortalUserActiveAndValid(user)) return false;
  return (
    user.role === 'master_admin' ||
    user.role === 'delegated_manager' ||
    user.role === 'operator'
  );
}

export function canUserAccessInstitution(
  user: PortalUser | null | undefined,
  institutionId: string
): boolean {
  if (!user || !isPortalUserActiveAndValid(user)) return false;
  if (user.role === 'master_admin') return true;
  const allowed = user.allowed_institutions || [];
  if (!user.institution_permissions?.can_view) return false;
  return allowed.includes('*') || allowed.includes(institutionId);
}

export function getEffectiveInstitutionPermissions(
  user: PortalUser | null | undefined,
  institutionId?: string
): InstitutionPermissions {
  if (!user || !isPortalUserActiveAndValid(user)) {
    return { ...EMPTY_INSTITUTION_PERMISSIONS };
  }
  if (user.role === 'master_admin') {
    return { ...FULL_INSTITUTION_PERMISSIONS };
  }
  const allowed = user.allowed_institutions || [];
  const hasInst = institutionId
    ? allowed.includes('*') || allowed.includes(institutionId)
    : allowed.length > 0;
  if (!hasInst) {
    return { ...EMPTY_INSTITUTION_PERMISSIONS };
  }
  return normalizeInstitutionPermissions(user.institution_permissions);
}

export type SessionResolution =
  | { ok: true; portalUser: PortalUser }
  | {
      ok: false;
      reason: 'email_unverified' | 'not_registered' | 'inactive' | 'expired';
      message: string;
      portalUser?: PortalUser;
    };

export async function resolvePortalSession(
  firebaseUser: User,
  recordLoginAudit = true
): Promise<SessionResolution> {
  const email = (firebaseUser.email || '').trim().toLowerCase();

  if (!firebaseUser.emailVerified) {
    return {
      ok: false,
      reason: 'email_unverified',
      message:
        'Seu e-mail ainda não foi verificado. Confirme o link enviado para sua caixa de entrada e clique em verificar novamente.',
    };
  }

  const userRef = doc(db, 'portal_users', firebaseUser.uid);
  const userSnap = await getDoc(userRef);

  let portalUser: PortalUser | null = null;

  if (userSnap.exists()) {
    portalUser = hydratePortalUser(
      firebaseUser.uid,
      userSnap.data() as Record<string, unknown>
    );
  } else if (email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    // Bootstrap automático e seguro do Master Admin inicial sem quebra de produção
    const nowIso = new Date().toISOString();
    const bootstrapPayload = {
      uid: firebaseUser.uid,
      email,
      nome: (firebaseUser.displayName || 'Master Admin Hemera').slice(0, 160),
      cargo: 'Diretoria / Master Admin',
      empresa: 'Hemera Gestão',
      setor_unidade: 'Todas as Unidades',
      role: 'master_admin' as PortalRole,
      status: 'ativo' as PortalUserStatus,
      can_register_users: true,
      unit_permissions: { '*': { ...FULL_OPERATIONAL_FLAGS } },
      allowed_institutions: ['*'],
      institution_permissions: { ...FULL_INSTITUTION_PERMISSIONS },
      access_expires_at: null,
      must_change_password: false,
      created_at: serverTimestamp(),
      created_by_uid: firebaseUser.uid,
      created_by_nome: (firebaseUser.displayName || email).slice(0, 160),
      inactivated_at: null,
      inactivated_by_uid: null,
      inactivated_by_nome: null,
      lgpd_accepted_at: null,
      lgpd_version: null,
      last_login_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    await setDoc(userRef, bootstrapPayload);
    portalUser = {
      ...bootstrapPayload,
      access_expires_at: null,
      created_at: nowIso,
      inactivated_at: null,
      lgpd_accepted_at: null,
      last_login_at: nowIso,
      updated_at: nowIso,
    };
  } else {
    // Verificar pré-cadastro em portal_invites/{emailToInviteId}
    const invId = emailToInviteId(email);
    const invRef = doc(db, 'portal_invites', invId);
    const invSnap = await getDoc(invRef);

    if (!invSnap.exists()) {
      if (recordLoginAudit) {
        await recordAuditEvent({
          fallbackActor: {
            uid: firebaseUser.uid,
            nome: firebaseUser.displayName || email,
            email,
            empresa: 'Não cadastrada',
            setor_unidade: 'Acesso negado',
          },
          event_type: 'LOGIN_BLOQUEADO_INATIVO',
          target_project_or_unit: 'portal',
          target_entity: 'auth_session',
          target_id: firebaseUser.uid,
          action_summary: `Acesso bloqueado para conta sem cadastro autorizado no portal (${email}).`,
        });
      }
      await signOutAdmin();
      return {
        ok: false,
        reason: 'not_registered',
        message:
          `A conta ${email} não possui cadastro ativo no portal. Solicite ao Master Admin o pré-cadastro do seu usuário.`,
      };
    }

    const inv = hydratePortalInvite(invId, invSnap.data() as Record<string, unknown>);
    const batch = writeBatch(db);
    batch.set(userRef, {
      uid: firebaseUser.uid,
      email: inv.email,
      nome: inv.nome,
      cargo: inv.cargo,
      empresa: inv.empresa,
      setor_unidade: inv.setor_unidade,
      role: inv.role,
      status: inv.status,
      can_register_users: inv.can_register_users,
      unit_permissions: inv.unit_permissions,
      allowed_institutions: inv.allowed_institutions || [],
      institution_permissions:
        inv.institution_permissions || { ...EMPTY_INSTITUTION_PERMISSIONS },
      access_expires_at: inv.access_expires_at
        ? Timestamp.fromDate(new Date(inv.access_expires_at))
        : null,
      must_change_password: inv.must_change_password,
      created_at: serverTimestamp(),
      created_by_uid: inv.created_by_uid,
      created_by_nome: inv.created_by_nome,
      inactivated_at: null,
      inactivated_by_uid: null,
      inactivated_by_nome: null,
      lgpd_accepted_at: null,
      lgpd_version: null,
      last_login_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    batch.delete(invRef);
    await batch.commit();

    const claimedSnap = await getDoc(userRef);
    portalUser = hydratePortalUser(
      firebaseUser.uid,
      claimedSnap.data() as Record<string, unknown>
    );
  }

  if (portalUser.status !== 'ativo') {
    if (recordLoginAudit) {
      await recordAuditEvent({
        actor: portalUser,
        event_type: 'LOGIN_BLOQUEADO_INATIVO',
        target_project_or_unit: 'portal',
        target_entity: 'portal_user',
        target_id: portalUser.uid,
        action_summary: `Tentativa de acesso bloqueada: usuário inativo (${portalUser.email}).`,
      });
    }
    await signOutAdmin();
    return {
      ok: false,
      reason: 'inactive',
      portalUser,
      message:
        'Seu cadastro está inativo no portal. Entre em contato com o administrador master para reativação.',
    };
  }

  if (isAccessExpired(portalUser)) {
    if (recordLoginAudit) {
      await recordAuditEvent({
        actor: portalUser,
        event_type: 'LOGIN_BLOQUEADO_EXPIRADO',
        target_project_or_unit: 'portal',
        target_entity: 'portal_user',
        target_id: portalUser.uid,
        action_summary: `Tentativa de acesso bloqueada: validade expirada em ${portalUser.access_expires_at} (${portalUser.email}).`,
      });
    }
    await signOutAdmin();
    return {
      ok: false,
      reason: 'expired',
      portalUser,
      message:
        'O prazo de validade do seu acesso ao portal expirou. Solicite prorrogação ao Master Admin.',
    };
  }

  if (recordLoginAudit) {
    try {
      await updateDoc(userRef, {
        last_login_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch {
      // Ignora erro caso já atualizado no mesmo segundo
    }
    await recordAuditEvent({
      actor: portalUser,
      event_type: 'LOGIN_SUCESSO',
      target_project_or_unit: 'portal',
      target_entity: 'auth_session',
      target_id: portalUser.uid,
      action_summary: `Login autorizado (${ROLE_LABELS[portalUser.role]}).`,
    });
  }

  return { ok: true, portalUser };
}

export async function acceptLgpdTerms(portalUser: PortalUser): Promise<PortalUser> {
  const userRef = doc(db, 'portal_users', portalUser.uid);
  await updateDoc(userRef, {
    lgpd_accepted_at: serverTimestamp(),
    lgpd_version: LGPD_CURRENT_VERSION,
    updated_at: serverTimestamp(),
  });
  const snap = await getDoc(userRef);
  const updated = hydratePortalUser(portalUser.uid, snap.data() as Record<string, unknown>);
  await recordAuditEvent({
    actor: updated,
    event_type: 'LGPD_ACCEPTED',
    target_project_or_unit: 'portal',
    target_entity: 'lgpd_consent',
    target_id: updated.uid,
    action_summary: `Ciência e aceite da Política de Privacidade / LGPD versão ${LGPD_CURRENT_VERSION}.`,
    route: '/lgpd',
    metadata: { lgpd_version: LGPD_CURRENT_VERSION },
  });
  return updated;
}

export async function clearMustChangePasswordFlag(portalUser: PortalUser): Promise<PortalUser> {
  const userRef = doc(db, 'portal_users', portalUser.uid);
  await updateDoc(userRef, {
    must_change_password: false,
    updated_at: serverTimestamp(),
  });
  const snap = await getDoc(userRef);
  return hydratePortalUser(portalUser.uid, snap.data() as Record<string, unknown>);
}

export async function listAllPortalUsersAndInvites(actor: PortalUser): Promise<{
  users: PortalUser[];
  invites: PortalInvite[];
}> {
  if (actor.role === 'master_admin') {
    const [uSnap, iSnap] = await Promise.all([
      getDocs(query(collection(db, 'portal_users'), limit(500))),
      getDocs(query(collection(db, 'portal_invites'), limit(500))),
    ]);
    return {
      users: uSnap.docs
        .map((d) => hydratePortalUser(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
      invites: iSnap.docs
        .map((d) => hydratePortalInvite(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    };
  }

  // Gestor delegado só consulta usuários e convites não-master
  const [uSnap, iSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'portal_users'),
        where('role', 'in', ['delegated_manager', 'operator', 'viewer']),
        limit(500)
      )
    ),
    getDocs(
      query(
        collection(db, 'portal_invites'),
        where('role', 'in', ['delegated_manager', 'operator', 'viewer']),
        limit(500)
      )
    ),
  ]);
  return {
    users: uSnap.docs
      .map((d) => hydratePortalUser(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    invites: iSnap.docs
      .map((d) => hydratePortalInvite(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
  };
}

export interface UpsertPortalAccessInput {
  email: string;
  nome: string;
  cargo: string;
  empresa: string;
  setor_unidade: string;
  role: PortalRole;
  status: PortalUserStatus;
  can_register_users: boolean;
  unit_permissions: UnitPermissionsMap;
  allowed_institutions?: string[];
  institution_permissions?: InstitutionPermissions;
  access_expires_at: string | null; // ISO UTC string or null
  must_change_password: boolean;
}

export async function createPortalInvite(
  actor: PortalUser,
  input: UpsertPortalAccessInput
): Promise<PortalInvite> {
  const email = input.email.trim().toLowerCase();
  const invId = emailToInviteId(email);
  const effectiveRole: PortalRole =
    actor.role === 'master_admin'
      ? input.role
      : input.role === 'operator' || input.role === 'viewer'
      ? input.role
      : 'viewer';

  const effectiveCanRegister =
    actor.role === 'master_admin' ? input.can_register_users : false;

  const payload = {
    id: invId,
    email: email.slice(0, 120),
    nome: input.nome.trim().slice(0, 160),
    cargo: input.cargo.trim().slice(0, 120),
    empresa: input.empresa.trim().slice(0, 160),
    setor_unidade: input.setor_unidade.trim().slice(0, 160),
    role: effectiveRole,
    status: actor.role === 'master_admin' ? input.status : ('ativo' as PortalUserStatus),
    can_register_users: effectiveCanRegister,
    unit_permissions: normalizeUnitPermissionsMap(input.unit_permissions),
    allowed_institutions:
      actor.role === 'master_admin'
        ? normalizeAllowedInstitutions(input.allowed_institutions)
        : [],
    institution_permissions:
      actor.role === 'master_admin'
        ? normalizeInstitutionPermissions(input.institution_permissions)
        : { ...EMPTY_INSTITUTION_PERMISSIONS },
    access_expires_at: input.access_expires_at
      ? Timestamp.fromDate(new Date(input.access_expires_at))
      : null,
    must_change_password: Boolean(input.must_change_password),
    created_at: serverTimestamp(),
    created_by_uid: actor.uid,
    created_by_nome: actor.nome.slice(0, 160),
  };

  await setDoc(doc(db, 'portal_invites', invId), payload);

  await recordAuditEvent({
    actor,
    event_type: 'USER_CREATED',
    target_project_or_unit: Object.keys(payload.unit_permissions).join(', ') || 'portal',
    target_entity: 'portal_invite',
    target_id: invId,
    action_summary: `Pré-cadastro criado para ${payload.nome} (${email}) com papel ${ROLE_LABELS[effectiveRole]}.`,
    metadata: {
      role: effectiveRole,
      expires_at: input.access_expires_at || 'vitalicio',
      can_register_users: effectiveCanRegister,
    },
  });

  const snap = await getDoc(doc(db, 'portal_invites', invId));
  return hydratePortalInvite(invId, snap.data() as Record<string, unknown>);
}

export async function updatePortalInvite(
  actor: PortalUser,
  invId: string,
  input: UpsertPortalAccessInput
): Promise<void> {
  await updateDoc(doc(db, 'portal_invites', invId), {
    nome: input.nome.trim().slice(0, 160),
    cargo: input.cargo.trim().slice(0, 120),
    empresa: input.empresa.trim().slice(0, 160),
    setor_unidade: input.setor_unidade.trim().slice(0, 160),
    role: input.role,
    status: input.status,
    can_register_users: input.can_register_users,
    unit_permissions: normalizeUnitPermissionsMap(input.unit_permissions),
    allowed_institutions: normalizeAllowedInstitutions(input.allowed_institutions),
    institution_permissions: normalizeInstitutionPermissions(input.institution_permissions),
    access_expires_at: input.access_expires_at
      ? Timestamp.fromDate(new Date(input.access_expires_at))
      : null,
    must_change_password: Boolean(input.must_change_password),
  });

  await recordAuditEvent({
    actor,
    event_type: 'PERMISSION_CHANGED',
    target_project_or_unit: Object.keys(input.unit_permissions).join(', ') || 'portal',
    target_entity: 'portal_invite',
    target_id: invId,
    action_summary: `Permissões do pré-cadastro ${input.nome} (${input.email}) atualizadas para ${ROLE_LABELS[input.role]}.`,
  });
}

export async function deletePortalInvite(actor: PortalUser, invite: PortalInvite): Promise<void> {
  await deleteDoc(doc(db, 'portal_invites', invite.id));
  await recordAuditEvent({
    actor,
    event_type: 'USER_INACTIVATED',
    target_project_or_unit: 'portal',
    target_entity: 'portal_invite',
    target_id: invite.id,
    action_summary: `Pré-cadastro removido para ${invite.nome} (${invite.email}).`,
  });
}

export async function updatePortalUserByMaster(
  actor: PortalUser,
  prevUser: PortalUser,
  input: UpsertPortalAccessInput
): Promise<PortalUser> {
  const userRef = doc(db, 'portal_users', prevUser.uid);
  const becameInactive = prevUser.status === 'ativo' && input.status === 'inativo';
  const becameActive = prevUser.status === 'inativo' && input.status === 'ativo';

  const nextPerms = normalizeUnitPermissionsMap(input.unit_permissions);
  const nextInstAllowed = normalizeAllowedInstitutions(input.allowed_institutions);
  const nextInstPerms = normalizeInstitutionPermissions(input.institution_permissions);
  const permissionsChanged =
    prevUser.role !== input.role ||
    prevUser.can_register_users !== input.can_register_users ||
    prevUser.access_expires_at !== input.access_expires_at ||
    JSON.stringify(prevUser.unit_permissions) !== JSON.stringify(nextPerms) ||
    JSON.stringify(prevUser.allowed_institutions || []) !== JSON.stringify(nextInstAllowed) ||
    JSON.stringify(prevUser.institution_permissions || EMPTY_INSTITUTION_PERMISSIONS) !==
      JSON.stringify(nextInstPerms);

  await updateDoc(userRef, {
    email: input.email.trim().toLowerCase().slice(0, 120),
    nome: input.nome.trim().slice(0, 160),
    cargo: input.cargo.trim().slice(0, 120),
    empresa: input.empresa.trim().slice(0, 160),
    setor_unidade: input.setor_unidade.trim().slice(0, 160),
    role: input.role,
    status: input.status,
    can_register_users: input.can_register_users,
    unit_permissions: nextPerms,
    allowed_institutions: nextInstAllowed,
    institution_permissions: nextInstPerms,
    access_expires_at: input.access_expires_at
      ? Timestamp.fromDate(new Date(input.access_expires_at))
      : null,
    must_change_password: Boolean(input.must_change_password),
    inactivated_at: becameInactive
      ? serverTimestamp()
      : becameActive
      ? null
      : prevUser.inactivated_at
      ? Timestamp.fromDate(new Date(prevUser.inactivated_at))
      : null,
    inactivated_by_uid: becameInactive
      ? actor.uid
      : becameActive
      ? null
      : prevUser.inactivated_by_uid,
    inactivated_by_nome: becameInactive
      ? actor.nome.slice(0, 160)
      : becameActive
      ? null
      : prevUser.inactivated_by_nome,
    updated_at: serverTimestamp(),
  });

  if (becameInactive) {
    await recordAuditEvent({
      actor,
      event_type: 'USER_INACTIVATED',
      target_project_or_unit: 'portal',
      target_entity: 'portal_user',
      target_id: prevUser.uid,
      action_summary: `Usuário inativado: ${input.nome} (${input.email}).`,
    });
  } else if (permissionsChanged) {
    await recordAuditEvent({
      actor,
      event_type: 'PERMISSION_CHANGED',
      target_project_or_unit: Object.keys(nextPerms).join(', ') || 'portal',
      target_entity: 'portal_user',
      target_id: prevUser.uid,
      action_summary: `Permissões/papel alterados para ${input.nome} (${ROLE_LABELS[input.role]}).`,
      metadata: {
        role: input.role,
        expires_at: input.access_expires_at || 'vitalicio',
        status: input.status,
      },
    });
  } else {
    await recordAuditEvent({
      actor,
      event_type: 'USER_UPDATED',
      target_project_or_unit: 'portal',
      target_entity: 'portal_user',
      target_id: prevUser.uid,
      action_summary: `Cadastro atualizado para ${input.nome} (${input.email}).`,
    });
  }

  const snap = await getDoc(userRef);
  return hydratePortalUser(prevUser.uid, snap.data() as Record<string, unknown>);
}
