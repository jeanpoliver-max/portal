import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FileSearch,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import {
  AUDIT_EVENT_LABELS,
  exportAuditLogsCsv,
  fetchAuditLogs,
  formatTimestampSaoPaulo,
  formatTimestampUtc,
} from '../services/auditLogs';
import {
  EMPTY_INSTITUTION_PERMISSIONS,
  EMPTY_UNIT_FLAGS,
  FULL_INSTITUTION_PERMISSIONS,
  FULL_OPERATIONAL_FLAGS,
  READ_ONLY_INSTITUTION_PERMISSIONS,
  READ_ONLY_UNIT_FLAGS,
  ROLE_LABELS,
  UpsertPortalAccessInput,
  createPortalInvite,
  deletePortalInvite,
  isAccessExpired,
  listAllPortalUsersAndInvites,
  normalizeAllowedInstitutions,
  normalizeFlags,
  normalizeInstitutionPermissions,
  updatePortalInvite,
  updatePortalUserByMaster,
} from '../services/rbac';
import { listAuthorizedInstitutions } from '../services/institutions';
import {
  AuditEventType,
  AuditLogEntry,
  DashboardUnitDatabase,
  Institution,
  InstitutionPermissions,
  PortalInvite,
  PortalRole,
  PortalUser,
  PortalUserStatus,
  UnitPermissionFlags,
  UnitPermissionsMap,
} from '../types/dashboard';

interface MasterAccessPanelProps {
  currentUser: PortalUser;
  units: DashboardUnitDatabase[];
  initialSubTab?: 'usuarios' | 'auditoria';
  onToast: (msg: string) => void;
  onRefreshCurrentUser: () => Promise<void>;
}

const PERM_COLUMNS: { key: keyof UnitPermissionFlags; label: string }[] = [
  { key: 'can_view', label: 'Visualizar' },
  { key: 'can_create_edit_goals', label: 'Metas / Prod.' },
  { key: 'can_manage_contracts', label: 'Contratos' },
  { key: 'can_download', label: 'Download' },
  { key: 'can_upload', label: 'Upload' },
  { key: 'can_delete', label: 'Excluir' },
];

const INST_PERM_LABELS: { key: keyof InstitutionPermissions; label: string }[] = [
  { key: 'can_view', label: 'Visualizar módulo' },
  { key: 'can_manage_institutions', label: 'Cadastrar / editar instituições' },
  { key: 'can_manage_documents', label: 'Gerenciar documentos' },
  { key: 'can_manage_cnds', label: 'Gerenciar e renovar CNDs' },
  { key: 'can_manage_municipalities', label: 'Gerenciar municípios' },
  { key: 'can_manage_contracts', label: 'Gerenciar contratos' },
  { key: 'can_manage_letters', label: 'Gerenciar ofícios' },
  { key: 'can_upload', label: 'Upload de arquivos' },
  { key: 'can_download', label: 'Download de arquivos' },
  { key: 'can_delete', label: 'Excluir registros' },
];

function isoToLocalDatetimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function localDatetimeInputToIso(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const MasterAccessPanel: React.FC<MasterAccessPanelProps> = ({
  currentUser,
  units,
  initialSubTab = 'usuarios',
  onToast,
  onRefreshCurrentUser,
}) => {
  const isMaster = currentUser.role === 'master_admin';
  const canDelegate = currentUser.can_register_users;

  const [subTab, setSubTab] = useState<'usuarios' | 'auditoria'>(
    isMaster ? initialSubTab : 'usuarios'
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [users, setUsers] = useState<PortalUser[]>([]);
  const [invites, setInvites] = useState<PortalInvite[]>([]);

  // Form state
  const [editMode, setEditMode] = useState<{
    kind: 'create' | 'user' | 'invite';
    id?: string;
    originalUser?: PortalUser;
  }>({ kind: 'create' });

  const [email, setEmail] = useState('');
  const [nome, setNome] = useState('');
  const [cargo, setCargo] = useState('');
  const [empresa, setEmpresa] = useState('Hemera Gestão');
  const [setorUnidade, setSetorUnidade] = useState('');
  const [role, setRole] = useState<PortalRole>('viewer');
  const [status, setStatus] = useState<PortalUserStatus>('ativo');
  const [canRegisterUsers, setCanRegisterUsers] = useState(false);
  const [neverExpires, setNeverExpires] = useState(true);
  const [expiresAtInput, setExpiresAtInput] = useState('');
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [unitPerms, setUnitPerms] = useState<UnitPermissionsMap>(() => {
    const firstId = units[0]?.id || 'upa-jetel-mendes';
    return { [firstId]: { ...READ_ONLY_UNIT_FLAGS } };
  });
  const [institutionsList, setInstitutionsList] = useState<Institution[]>([]);
  const [allowedInstitutions, setAllowedInstitutions] = useState<string[]>([]);
  const [instPerms, setInstPerms] = useState<InstitutionPermissions>({
    ...EMPTY_INSTITUTION_PERMISSIONS,
  });
  const [formError, setFormError] = useState<string | null>(null);

  // Audit logs state (master_admin only)
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [filterEvent, setFilterEvent] = useState<AuditEventType | 'todos'>('todos');
  const [filterUser, setFilterUser] = useState('');
  const [filterEmpresa, setFilterEmpresa] = useState('');
  const [filterUnit, setFilterUnit] = useState('');
  const [filterDateStart, setFilterDateStart] = useState('');
  const [filterDateEnd, setFilterDateEnd] = useState('');

  const loadUsersAndInvites = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listAllPortalUsersAndInvites(currentUser);
      setUsers(res.users);
      setInvites(res.invites);
    } catch {
      onToast('Não foi possível carregar a lista de usuários.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, onToast]);

  const loadLogs = useCallback(async () => {
    if (!isMaster) return;
    setLogsLoading(true);
    try {
      const data = await fetchAuditLogs(500);
      setLogs(data);
    } catch {
      onToast('Não foi possível carregar os logs de auditoria.');
    } finally {
      setLogsLoading(false);
    }
  }, [isMaster, onToast]);

  useEffect(() => {
    void loadUsersAndInvites();
    if (isMaster) {
      void loadLogs();
      void listAuthorizedInstitutions(currentUser)
        .then(setInstitutionsList)
        .catch(() => setInstitutionsList([]));
    }
  }, [currentUser, isMaster, loadLogs, loadUsersAndInvites]);

  const unitScopeOptions = useMemo(() => {
    const allUnits = units.map((u) => ({
      id: u.id,
      label: `${u.unidade.nome} (${u.unidade.municipio})`,
    }));
    if (isMaster) {
      return [
        { id: '*', label: 'Todas as Unidades / Projetos (Escopo Global *)' },
        ...allUnits,
      ];
    }
    // Gestor delegado só vê unidades/escopo onde ele mesmo possui ao menos can_view
    const options: { id: string; label: string }[] = [];
    if (currentUser.unit_permissions['*']?.can_view) {
      options.push({ id: '*', label: 'Todas as Unidades (limitado às suas permissões)' });
    }
    allUnits.forEach((u) => {
      if (
        currentUser.unit_permissions[u.id]?.can_view ||
        currentUser.unit_permissions['*']?.can_view
      ) {
        options.push(u);
      }
    });
    return options;
  }, [currentUser.unit_permissions, isMaster, units]);

  const getMaxAllowedFlagsForUnit = (unitKey: string): UnitPermissionFlags => {
    if (isMaster) return FULL_OPERATIONAL_FLAGS;
    const exact = currentUser.unit_permissions[unitKey];
    const wild = currentUser.unit_permissions['*'];
    return {
      can_view: Boolean(exact?.can_view || wild?.can_view),
      can_create_edit_goals: Boolean(
        exact?.can_create_edit_goals || wild?.can_create_edit_goals
      ),
      can_manage_contracts: Boolean(
        exact?.can_manage_contracts || wild?.can_manage_contracts
      ),
      can_download: Boolean(exact?.can_download || wild?.can_download),
      can_upload: Boolean(exact?.can_upload || wild?.can_upload),
      can_delete: Boolean(exact?.can_delete || wild?.can_delete),
    };
  };

  const resetForm = () => {
    const defaultKey = unitScopeOptions[0]?.id || units[0]?.id || 'upa-jetel-mendes';
    setEditMode({ kind: 'create' });
    setEmail('');
    setNome('');
    setCargo('');
    setEmpresa('Hemera Gestão');
    setSetorUnidade('');
    setRole('viewer');
    setStatus('ativo');
    setCanRegisterUsers(false);
    setNeverExpires(isMaster ? true : currentUser.access_expires_at === null);
    setExpiresAtInput(
      !isMaster && currentUser.access_expires_at
        ? isoToLocalDatetimeInput(currentUser.access_expires_at)
        : ''
    );
    setMustChangePassword(false);
    setUnitPerms({ [defaultKey]: { ...READ_ONLY_UNIT_FLAGS } });
    setAllowedInstitutions([]);
    setInstPerms({ ...EMPTY_INSTITUTION_PERMISSIONS });
    setFormError(null);
  };

  const applyPresetReadOnly = () => {
    const targetId = units[0]?.id || 'upa-jetel-mendes';
    setRole('viewer');
    setCanRegisterUsers(false);
    setUnitPerms({ [targetId]: { ...READ_ONLY_UNIT_FLAGS } });
    if (neverExpires) {
      const plus30 = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      setNeverExpires(false);
      setExpiresAtInput(
        `${plus30.getFullYear()}-${pad(plus30.getMonth() + 1)}-${pad(
          plus30.getDate()
        )}T23:59`
      );
    }
  };

  const applyPresetFullMultiProject = () => {
    if (!isMaster) return;
    setRole('operator');
    setCanRegisterUsers(false);
    setNeverExpires(true);
    setExpiresAtInput('');
    setUnitPerms({ '*': { ...FULL_OPERATIONAL_FLAGS } });
  };

  const handleTogglePermFlag = (
    unitKey: string,
    flag: keyof UnitPermissionFlags,
    checked: boolean
  ) => {
    const maxFlags = getMaxAllowedFlagsForUnit(unitKey);
    if (checked && !maxFlags[flag]) return;

    setUnitPerms((prev) => {
      const cur = normalizeFlags(prev[unitKey] || EMPTY_UNIT_FLAGS);
      const nextFlags: UnitPermissionFlags = { ...cur, [flag]: checked };
      // Se ativar qualquer operação, garantir can_view=true
      if (checked && flag !== 'can_view') {
        nextFlags.can_view = maxFlags.can_view;
      }
      // Se desmarcar can_view, desmarcar todas as ações naquela unidade
      if (!checked && flag === 'can_view') {
        return { ...prev, [unitKey]: { ...EMPTY_UNIT_FLAGS } };
      }
      return { ...prev, [unitKey]: nextFlags };
    });
  };

  const handleSubmitAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setFormError('Informe um e-mail válido.');
      return;
    }
    if (!nome.trim()) {
      setFormError('Informe o nome completo do usuário.');
      return;
    }

    let isoExpiry: string | null = null;
    if (!neverExpires) {
      isoExpiry = localDatetimeInputToIso(expiresAtInput);
      if (!isoExpiry) {
        setFormError('Informe uma data e hora válida de expiração ou selecione "Não expira".');
        return;
      }
    }

    if (!isMaster) {
      if (currentUser.access_expires_at) {
        if (!isoExpiry || new Date(isoExpiry) > new Date(currentUser.access_expires_at)) {
          setFormError(
            'Como gestor delegado temporário, você não pode conceder acesso sem expiração ou além do seu próprio prazo.'
          );
          return;
        }
      }
    }

    // Filtrar apenas unidades com pelo menos can_view == true (ou todas se role == master_admin)
    const cleanPerms: UnitPermissionsMap = {};
    if (role === 'master_admin' && isMaster) {
      cleanPerms['*'] = { ...FULL_OPERATIONAL_FLAGS };
    } else {
      Object.entries(unitPerms).forEach(([uKey, flags]) => {
        if (
          flags.can_view ||
          flags.can_create_edit_goals ||
          flags.can_manage_contracts ||
          flags.can_download ||
          flags.can_upload ||
          flags.can_delete
        ) {
          cleanPerms[uKey] = normalizeFlags({ ...flags, can_view: true });
        }
      });
      if (Object.keys(cleanPerms).length === 0) {
        setFormError('Conceda ao menos a permissão de visualização em 1 unidade/projeto.');
        return;
      }
    }

    const input: UpsertPortalAccessInput = {
      email: cleanEmail,
      nome: nome.trim(),
      cargo: cargo.trim() || 'Colaborador',
      empresa: empresa.trim() || 'Hemera Gestão',
      setor_unidade: setorUnidade.trim() || 'Operação',
      role: isMaster ? role : role === 'operator' ? 'operator' : 'viewer',
      status: isMaster ? status : 'ativo',
      can_register_users: isMaster ? canRegisterUsers : false,
      unit_permissions: cleanPerms,
      allowed_institutions:
        isMaster && role === 'master_admin'
          ? ['*']
          : isMaster
          ? normalizeAllowedInstitutions(allowedInstitutions)
          : [],
      institution_permissions:
        isMaster && role === 'master_admin'
          ? { ...FULL_INSTITUTION_PERMISSIONS }
          : isMaster
          ? normalizeInstitutionPermissions(instPerms)
          : { ...EMPTY_INSTITUTION_PERMISSIONS },
      access_expires_at: isoExpiry,
      must_change_password: mustChangePassword,
    };

    setSaving(true);
    try {
      if (editMode.kind === 'user' && editMode.originalUser && isMaster) {
        await updatePortalUserByMaster(currentUser, editMode.originalUser, input);
        onToast(`Usuário ${input.nome} atualizado com sucesso.`);
        if (editMode.originalUser.uid === currentUser.uid) {
          await onRefreshCurrentUser();
        }
      } else if (editMode.kind === 'invite' && editMode.id && isMaster) {
        await updatePortalInvite(currentUser, editMode.id, input);
        onToast(`Pré-cadastro de ${input.nome} atualizado.`);
      } else {
        await createPortalInvite(currentUser, input);
        onToast(
          `Pré-cadastro salvo para ${input.email}. O vínculo automático ocorre no primeiro login verificado.`
        );
      }
      resetForm();
      await loadUsersAndInvites();
      if (isMaster) await loadLogs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setFormError(
        msg.includes('permission')
          ? 'Permissão negada pelas regras de segurança do servidor.'
          : 'Erro ao salvar cadastro de acesso.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleQuickToggleStatus = async (target: PortalUser) => {
    if (!isMaster) return;
    if (target.uid === currentUser.uid) {
      onToast('Não é possível inativar o próprio Master Admin ativo.');
      return;
    }
    const nextStatus: PortalUserStatus = target.status === 'ativo' ? 'inativo' : 'ativo';
    setSaving(true);
    try {
      await updatePortalUserByMaster(currentUser, target, {
        email: target.email,
        nome: target.nome,
        cargo: target.cargo,
        empresa: target.empresa,
        setor_unidade: target.setor_unidade,
        role: target.role,
        status: nextStatus,
        can_register_users: target.can_register_users,
        unit_permissions: target.unit_permissions,
        allowed_institutions: target.allowed_institutions || [],
        institution_permissions: target.institution_permissions || {
          ...EMPTY_INSTITUTION_PERMISSIONS,
        },
        access_expires_at: target.access_expires_at,
        must_change_password: target.must_change_password,
      });
      onToast(
        nextStatus === 'inativo'
          ? `Usuário ${target.nome} inativado e bloqueado.`
          : `Usuário ${target.nome} reativado.`
      );
      await loadUsersAndInvites();
      await loadLogs();
    } catch {
      onToast('Falha ao atualizar status do usuário.');
    } finally {
      setSaving(false);
    }
  };

  const filteredLogs = useMemo(() => {
    return logs.filter((l) => {
      if (filterEvent !== 'todos' && l.event_type !== filterEvent) return false;
      if (filterUser.trim()) {
        const q = filterUser.trim().toLowerCase();
        if (
          !l.actor_nome.toLowerCase().includes(q) &&
          !l.actor_email.toLowerCase().includes(q) &&
          !l.actor_uid.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      if (filterEmpresa.trim()) {
        if (!l.empresa.toLowerCase().includes(filterEmpresa.trim().toLowerCase())) {
          return false;
        }
      }
      if (filterUnit.trim()) {
        const uq = filterUnit.trim().toLowerCase();
        if (
          !l.target_project_or_unit.toLowerCase().includes(uq) &&
          !l.setor_unidade.toLowerCase().includes(uq) &&
          !(l.institution_id || '').toLowerCase().includes(uq)
        ) {
          return false;
        }
      }
      if (filterDateStart) {
        const logDay = new Date(l.timestamp).toLocaleDateString('en-CA', {
          timeZone: 'America/Sao_Paulo',
        });
        if (logDay < filterDateStart) return false;
      }
      if (filterDateEnd) {
        const logDay = new Date(l.timestamp).toLocaleDateString('en-CA', {
          timeZone: 'America/Sao_Paulo',
        });
        if (logDay > filterDateEnd) return false;
      }
      return true;
    });
  }, [
    filterDateEnd,
    filterDateStart,
    filterEmpresa,
    filterEvent,
    filterUnit,
    filterUser,
    logs,
  ]);

  if (!isMaster && !canDelegate) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        <p className="font-semibold">Acesso restrito</p>
        <p className="mt-1 text-xs">
          Somente o usuário Master Admin pode acessar o Cadastro Master de Acesso e os Logs de Auditoria.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-xl border border-[#0a2540]/25 border-t-4 border-t-[#0a2540] bg-gradient-to-b from-[#edf2f7]/90 to-white p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0a2540] text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0a2540]">
                Governança e Controle de Acessos
              </p>
              <h2 className="mt-0.5 font-display text-xl font-bold text-slate-900">
                {isMaster
                  ? 'Cadastro Master de Acesso, RBAC e Auditoria'
                  : 'Delegação de Cadastros (Escopo Permitido)'}
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                {isMaster
                  ? 'Governança centralizada de usuários, papéis, datas de expiração, permissões granulares por unidade e trilha imutável de auditoria.'
                  : 'Você possui delegação limitada para pré-cadastrar operadores ou leitores dentro das suas próprias unidades e permissões.'}
              </p>
            </div>
          </div>

          {isMaster && (
            <div className="flex items-center gap-1 rounded-lg border border-[#0a2540]/20 bg-[#edf2f7] p-1 shrink-0">
              <button
                type="button"
                onClick={() => setSubTab('usuarios')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  subTab === 'usuarios'
                    ? 'bg-[#0a2540] text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                Usuários e Permissões
              </button>
              <button
                type="button"
                onClick={() => setSubTab('auditoria')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  subTab === 'auditoria'
                    ? 'bg-[#0a2540] text-white'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
              >
                <FileSearch className="h-3.5 w-3.5" />
                Logs de Auditoria ({logs.length})
              </button>
            </div>
          )}
        </div>
      </div>

      {subTab === 'usuarios' && (
        <div className="space-y-6">
          {/* Form Create / Edit User or Invite */}
          <form
            onSubmit={(e) => void handleSubmitAccess(e)}
            className="rounded-xl border border-[#0a2540]/15 bg-white p-5 sm:p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-[#0a2540]" />
                <h3 className="font-display text-base font-semibold text-slate-900">
                  {editMode.kind === 'user'
                    ? `Editar Usuário Ativo (${editMode.originalUser?.email})`
                    : editMode.kind === 'invite'
                    ? `Editar Pré-Cadastro (${email})`
                    : 'Novo Usuário / Pré-Cadastro de Acesso'}
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={applyPresetReadOnly}
                  className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  Modelo: Somente Leitura c/ Expiração
                </button>
                {isMaster && (
                  <button
                    type="button"
                    onClick={applyPresetFullMultiProject}
                    className="h-8 rounded-lg border border-teal-200 bg-teal-50 px-2.5 text-[11px] font-semibold text-[#0F4C5C] hover:bg-teal-100 cursor-pointer"
                  >
                    Modelo: Operador Total Multiprojeto (Vitalício)
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Nome Completo</label>
                <input
                  type="text"
                  required
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Ex.: Maria Oliveira"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  E-mail de Autenticação
                </label>
                <input
                  type="email"
                  required
                  disabled={editMode.kind !== 'create'}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nome@hemeragestao.com.br"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Cargo / Função</label>
                <input
                  type="text"
                  value={cargo}
                  onChange={(e) => setCargo(e.target.value)}
                  placeholder="Ex.: Auditoria / Coordenação"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Empresa</label>
                <input
                  type="text"
                  value={empresa}
                  onChange={(e) => setEmpresa(e.target.value)}
                  placeholder="Ex.: Hemera Gestão"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Setor / Unidade de Lotação
                </label>
                <input
                  type="text"
                  value={setorUnidade}
                  onChange={(e) => setSetorUnidade(e.target.value)}
                  placeholder="Ex.: UPA 24h Jetel Mendes"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Papel (Role)</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as PortalRole)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                >
                  <option value="viewer">Somente Leitura</option>
                  <option value="operator">Operador de Projeto</option>
                  {isMaster && (
                    <>
                      <option value="delegated_manager">Gestor Delegado</option>
                      <option value="master_admin">Master Admin</option>
                    </>
                  )}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4 lg:grid-cols-3">
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-800">
                  Validade do Acesso
                </span>
                <div className="flex flex-col gap-2 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="expiryMode"
                      checked={neverExpires}
                      disabled={!isMaster && currentUser.access_expires_at !== null}
                      onChange={() => {
                        setNeverExpires(true);
                        setExpiresAtInput('');
                      }}
                    />
                    <span>Vitalício (Não expira — acesso contínuo)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="expiryMode"
                      checked={!neverExpires}
                      onChange={() => setNeverExpires(false)}
                    />
                    <span>Expirar em data e hora determinada</span>
                  </label>
                </div>
                {!neverExpires && (
                  <input
                    type="datetime-local"
                    required
                    value={expiresAtInput}
                    onChange={(e) => setExpiresAtInput(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                )}
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-800">
                  Situação e Primeiro Acesso
                </span>
                {isMaster && (
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as PortalUserStatus)}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  >
                    <option value="ativo">Ativo</option>
                    <option value="inativo">Inativo (Bloqueado)</option>
                  </select>
                )}
                <label className="flex items-center gap-2 pt-1 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mustChangePassword}
                    onChange={(e) => setMustChangePassword(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Exigir troca de senha no 1º acesso (login por senha)
                </label>
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-800">
                  Delegação de Cadastro
                </span>
                {isMaster ? (
                  <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={role === 'master_admin' ? true : canRegisterUsers}
                      disabled={role === 'master_admin'}
                      onChange={(e) => setCanRegisterUsers(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <span>
                      Permitir cadastrar usuários comuns dentro do escopo (
                      <code>can_register_users</code>). Nunca edita ou cria Master Admin.
                    </span>
                  </label>
                ) : (
                  <p className="text-xs text-slate-500">
                    Usuários criados por delegação recebem apenas acesso padrão dentro do seu próprio escopo autorizado.
                  </p>
                )}
              </div>
            </div>

            {/* Granular Matrix */}
            {role === 'master_admin' && isMaster ? (
              <div className="rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-3 text-xs text-teal-950">
                <strong>Master Admin:</strong> possui acesso irrestrito a todas as unidades, operações, Cadastro Master de Acesso e Logs de Auditoria.
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-800">
                    Matriz Granular de Permissões por Unidade / Projeto
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    Marque exatamente o que este usuário pode fazer em cada unidade.
                  </span>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                        <th className="px-3 py-2.5">Unidade / Projeto</th>
                        {PERM_COLUMNS.map((col) => (
                          <th key={col.key} className="px-3 py-2.5 text-center whitespace-nowrap">
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {unitScopeOptions.map((u) => {
                        const flags = normalizeFlags(unitPerms[u.id]);
                        const maxFlags = getMaxAllowedFlagsForUnit(u.id);
                        return (
                          <tr key={u.id} className="hover:bg-slate-50">
                            <td className="px-3 py-2.5 font-medium text-slate-800">
                              {u.label}
                            </td>
                            {PERM_COLUMNS.map((col) => {
                              const allowed = maxFlags[col.key];
                              return (
                                <td key={col.key} className="px-3 py-2.5 text-center">
                                  <input
                                    type="checkbox"
                                    disabled={!allowed}
                                    checked={flags[col.key]}
                                    onChange={(e) =>
                                      handleTogglePermFlag(u.id, col.key, e.target.checked)
                                    }
                                    className="h-4 w-4 rounded border-slate-300 text-[#0F4C5C] disabled:opacity-35 cursor-pointer"
                                  />
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {isMaster && (
                  <div className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-slate-800">
                          Acesso ao Módulo Instituições (Isolamento Total)
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Vincule explicitamente quais instituições este usuário pode acessar e suas ações permitidas.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setInstPerms({ ...READ_ONLY_INSTITUTION_PERMISSIONS });
                            if (allowedInstitutions.length === 0 && institutionsList[0]) {
                              setAllowedInstitutions([institutionsList[0].id]);
                            }
                          }}
                          className="h-7 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          Somente Leitura
                        </button>
                        <button
                          type="button"
                          onClick={() => setInstPerms({ ...FULL_INSTITUTION_PERMISSIONS })}
                          className="h-7 rounded border border-[#00609e]/30 bg-white px-2 text-[11px] font-semibold text-[#00609e] hover:bg-slate-100 cursor-pointer"
                        >
                          Todas as Permissões
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={allowedInstitutions.includes('*')}
                          onChange={(e) =>
                            setAllowedInstitutions(e.target.checked ? ['*'] : [])
                          }
                          className="rounded border-slate-300"
                        />
                        <span className="font-semibold text-slate-800">Todas (*)</span>
                      </label>
                      {institutionsList.map((inst) => (
                        <label
                          key={inst.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            disabled={allowedInstitutions.includes('*')}
                            checked={
                              allowedInstitutions.includes('*') ||
                              allowedInstitutions.includes(inst.id)
                            }
                            onChange={(e) =>
                              setAllowedInstitutions((prev) =>
                                e.target.checked
                                  ? [...prev.filter((id) => id !== '*'), inst.id]
                                  : prev.filter((id) => id !== inst.id)
                              )
                            }
                            className="rounded border-slate-300"
                          />
                          <span className="text-slate-700">
                            {inst.nome_fantasia}
                            {inst.entity_type === 'parceiro' && (
                              <span className="ml-1 text-[10px] font-semibold text-[#0F4C5C]">
                                (Parceiro)
                              </span>
                            )}
                          </span>
                        </label>
                      ))}
                      {institutionsList.length === 0 && (
                        <span className="text-[11px] text-slate-500">
                          Nenhuma instituição cadastrada ainda (você pode usar &quot;Todas (*)&quot; ou vincular após cadastrar).
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2 border-t border-slate-200 pt-3 sm:grid-cols-2 lg:grid-cols-5">
                      {INST_PERM_LABELS.map((item) => (
                        <label
                          key={item.key}
                          className="inline-flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={instPerms[item.key]}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setInstPerms((prev) => {
                                const next = { ...prev, [item.key]: checked };
                                if (checked && item.key !== 'can_view') next.can_view = true;
                                if (!checked && item.key === 'can_view') {
                                  return { ...EMPTY_INSTITUTION_PERMISSIONS };
                                }
                                return next;
                              });
                            }}
                            className="rounded border-slate-300"
                          />
                          <span>{item.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {formError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
              {editMode.kind !== 'create' && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar edição
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] disabled:opacity-60 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                {saving
                  ? 'Salvando...'
                  : editMode.kind !== 'create'
                  ? 'Salvar Alterações'
                  : 'Salvar Cadastro / Pré-Autorização'}
              </button>
            </div>
          </form>

          {/* Active Users Table */}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Usuários Vinculados ({users.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Histórico cadastral completo com responsável pela criação e eventual inativação.
                </p>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadUsersAndInvites()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Atualizar
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="px-4 py-3">Usuário / Empresa</th>
                    <th className="px-4 py-3">Papel & Delegação</th>
                    <th className="px-4 py-3">Status & Validade</th>
                    <th className="px-4 py-3">Auditoria Cadastral</th>
                    <th className="px-4 py-3">LGPD</th>
                    {isMaster && <th className="px-4 py-3 text-right">Ações</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {users.map((u) => {
                    const expired = isAccessExpired(u);
                    return (
                      <tr key={u.uid} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{u.nome}</p>
                          <p className="font-mono text-[11px] text-slate-600">{u.email}</p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {[u.cargo, u.empresa, u.setor_unidade].filter(Boolean).join(' · ')}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-800">{ROLE_LABELS[u.role]}</p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {u.can_register_users
                              ? 'Pode pré-cadastrar usuários'
                              : 'Sem delegação de cadastro'}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Escopo:{' '}
                            {Object.keys(u.unit_permissions).includes('*')
                              ? 'Todas (*)'
                              : Object.keys(u.unit_permissions).join(', ') || '—'}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          {u.status === 'inativo' ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                              <UserX className="h-3.5 w-3.5" />
                              Inativo
                            </span>
                          ) : expired ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                              <ShieldAlert className="h-3.5 w-3.5" />
                              Expirado
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Ativo
                            </span>
                          )}
                          <p className="mt-1 font-mono text-[11px] text-slate-600">
                            {u.access_expires_at
                              ? `Expira: ${formatTimestampSaoPaulo(u.access_expires_at)}`
                              : 'Vitalício (Não expira)'}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-[11px] text-slate-600 space-y-1">
                          <p>
                            Criado: <span className="font-mono">{formatTimestampSaoPaulo(u.created_at)}</span>{' '}
                            por <strong>{u.created_by_nome}</strong>
                          </p>
                          {u.inactivated_at && (
                            <p className="text-red-700">
                              Inativado:{' '}
                              <span className="font-mono">
                                {formatTimestampSaoPaulo(u.inactivated_at)}
                              </span>{' '}
                              por <strong>{u.inactivated_by_nome || 'Master Admin'}</strong>
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[11px]">
                          {u.lgpd_accepted_at ? (
                            <span className="font-medium text-emerald-700">
                              Aceito ({u.lgpd_version || '—'})
                            </span>
                          ) : (
                            <span className="text-slate-400">Pendente 1º acesso</span>
                          )}
                        </td>
                        {isMaster && (
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditMode({ kind: 'user', id: u.uid, originalUser: u });
                                setEmail(u.email);
                                setNome(u.nome);
                                setCargo(u.cargo);
                                setEmpresa(u.empresa);
                                setSetorUnidade(u.setor_unidade);
                                setRole(u.role);
                                setStatus(u.status);
                                setCanRegisterUsers(u.can_register_users);
                                setNeverExpires(!u.access_expires_at);
                                setExpiresAtInput(isoToLocalDatetimeInput(u.access_expires_at));
                                setMustChangePassword(u.must_change_password);
                                setUnitPerms(u.unit_permissions);
                                setAllowedInstitutions(u.allowed_institutions || []);
                                setInstPerms(
                                  normalizeInstitutionPermissions(u.institution_permissions)
                                );
                                setFormError(null);
                              }}
                              className="text-slate-500 hover:text-teal-700 cursor-pointer"
                              title="Editar usuário e permissões"
                            >
                              <Edit3 className="inline h-3.5 w-3.5" />
                            </button>
                            {u.uid !== currentUser.uid && (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleQuickToggleStatus(u)}
                                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                                  u.status === 'ativo'
                                    ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                }`}
                              >
                                {u.status === 'ativo' ? (
                                  <>
                                    <Lock className="h-3 w-3" />
                                    Inativar
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="h-3 w-3" />
                                    Reativar
                                  </>
                                )}
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pending Invites Table */}
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Pré-Cadastros Aguardando 1º Acesso ({invites.length})
              </h3>
              <p className="text-xs text-slate-500">
                Quando o usuário autenticar com o e-mail listado (Google ou E-mail/Senha verificado), suas permissões serão vinculadas automaticamente.
              </p>
            </div>

            {invites.length === 0 ? (
              <div className="px-6 py-8 text-center text-xs text-slate-500">
                Nenhum pré-cadastro pendente de primeiro acesso.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                      <th className="px-4 py-3">Convidado / E-mail</th>
                      <th className="px-4 py-3">Papel</th>
                      <th className="px-4 py-3">Validade</th>
                      <th className="px-4 py-3">Criado por</th>
                      {isMaster && <th className="px-4 py-3 text-right">Ações</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {invites.map((inv) => (
                      <tr key={inv.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{inv.nome}</p>
                          <p className="font-mono text-[11px] text-slate-600">{inv.email}</p>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-800">
                          {ROLE_LABELS[inv.role]}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                          {inv.access_expires_at ? (
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3 text-amber-600" />
                              {formatTimestampSaoPaulo(inv.access_expires_at)}
                            </span>
                          ) : (
                            'Vitalício (Não expira)'
                          )}
                        </td>
                        <td className="px-4 py-3 text-[11px] text-slate-600">
                          {inv.created_by_nome} ·{' '}
                          <span className="font-mono">{formatTimestampSaoPaulo(inv.created_at)}</span>
                        </td>
                        {isMaster && (
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditMode({ kind: 'invite', id: inv.id });
                                setEmail(inv.email);
                                setNome(inv.nome);
                                setCargo(inv.cargo);
                                setEmpresa(inv.empresa);
                                setSetorUnidade(inv.setor_unidade);
                                setRole(inv.role);
                                setStatus(inv.status);
                                setCanRegisterUsers(inv.can_register_users);
                                setNeverExpires(!inv.access_expires_at);
                                setExpiresAtInput(isoToLocalDatetimeInput(inv.access_expires_at));
                                setMustChangePassword(inv.must_change_password);
                                setUnitPerms(inv.unit_permissions);
                                setAllowedInstitutions(inv.allowed_institutions || []);
                                setInstPerms(
                                  normalizeInstitutionPermissions(inv.institution_permissions)
                                );
                              }}
                              className="text-slate-500 hover:text-teal-700 cursor-pointer"
                              title="Editar pré-cadastro"
                            >
                              <Edit3 className="inline h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await deletePortalInvite(currentUser, inv);
                                onToast('Pré-cadastro removido.');
                                await loadUsersAndInvites();
                              }}
                              className="text-slate-500 hover:text-red-600 cursor-pointer"
                              title="Excluir pré-cadastro"
                            >
                              <Trash2 className="inline h-3.5 w-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'auditoria' && isMaster && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Trilha de Auditoria Imutável (Append-Only)
                </h3>
                <p className="text-xs text-slate-500">
                  Horário exibido em Brasília (America/Sao_Paulo) com registro UTC original no servidor.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={logsLoading}
                  onClick={() => void loadLogs()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {logsLoading ? 'Carregando...' : 'Atualizar Logs'}
                </button>
                <button
                  type="button"
                  disabled={filteredLogs.length === 0}
                  onClick={() => exportAuditLogsCsv(filteredLogs)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-3.5 text-xs font-semibold text-white hover:bg-[#0B3A47] disabled:opacity-50 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar CSV ({filteredLogs.length})
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <div>
                <label className="block text-[11px] font-medium text-slate-500">
                  Tipo de Evento
                </label>
                <select
                  value={filterEvent}
                  onChange={(e) => setFilterEvent(e.target.value as AuditEventType | 'todos')}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800"
                >
                  <option value="todos">Todos os eventos</option>
                  {(Object.keys(AUDIT_EVENT_LABELS) as AuditEventType[]).map((ev) => (
                    <option key={ev} value={ev}>
                      {AUDIT_EVENT_LABELS[ev]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500">
                  Data Inicial
                </label>
                <input
                  type="date"
                  value={filterDateStart}
                  onChange={(e) => setFilterDateStart(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500">
                  Data Final
                </label>
                <input
                  type="date"
                  value={filterDateEnd}
                  onChange={(e) => setFilterDateEnd(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500">Usuário</label>
                <input
                  type="text"
                  value={filterUser}
                  onChange={(e) => setFilterUser(e.target.value)}
                  placeholder="Nome ou e-mail..."
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500">Empresa</label>
                <input
                  type="text"
                  value={filterEmpresa}
                  onChange={(e) => setFilterEmpresa(e.target.value)}
                  placeholder="Filtrar empresa..."
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500">
                  Unidade / Projeto
                </label>
                <input
                  type="text"
                  value={filterUnit}
                  onChange={(e) => setFilterUnit(e.target.value)}
                  placeholder="Unidade ou setor..."
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800"
                />
              </div>
            </div>
          </div>

          {/* Logs Table */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-4 py-3 whitespace-nowrap">Data / Hora (Brasília · UTC)</th>
                  <th className="px-4 py-3">Evento</th>
                  <th className="px-4 py-3">Ator / Empresa / Setor</th>
                  <th className="px-4 py-3">Unidade / Entidade</th>
                  <th className="px-4 py-3">Resumo da Ação e Rota</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Nenhum registro de auditoria encontrado para os filtros selecionados.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono whitespace-nowrap text-[11px]">
                        <p className="font-semibold text-slate-900">
                          {formatTimestampSaoPaulo(l.timestamp)}
                        </p>
                        <p className="text-slate-400">{formatTimestampUtc(l.timestamp)}</p>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            l.event_type.includes('BLOQUEADO') || l.event_type === 'RECORD_DELETED'
                              ? 'text-red-700'
                              : l.event_type.includes('PERMISSION') ||
                                l.event_type.includes('USER')
                              ? 'text-amber-800'
                              : 'text-[#0F4C5C]'
                          }`}
                        >
                          {l.event_type}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-slate-900">{l.actor_nome}</p>
                        <p className="font-mono text-[11px] text-slate-500">{l.actor_email}</p>
                        <p className="text-[11px] text-slate-500">
                          {l.empresa} · {l.setor_unidade}
                        </p>
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-slate-800">{l.target_project_or_unit}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {l.target_entity} · {l.target_id}
                        </p>
                        {l.institution_id && (
                          <p className="font-mono text-[10px] text-[#00609e]">
                            Instituição: {l.institution_id}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="text-slate-800">{l.action_summary}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-400">{l.route}</p>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
