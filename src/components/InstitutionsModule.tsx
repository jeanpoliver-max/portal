import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Briefcase,
  Building2,
  Edit3,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { recordAuditEvent } from '../services/auditLogs';
import {
  BR_UFS,
  PARTNER_SEGMENT_OPTIONS,
  UpsertInstitutionInput,
  deleteInstitutionRecord,
  getUnitInstitutionMatch,
  listAuthorizedInstitutions,
  saveInstitution,
  toggleInstitutionStatus,
} from '../services/institutions';
import { getEffectiveInstitutionPermissions } from '../services/rbac';
import {
  DashboardUnitDatabase,
  Institution,
  InstitutionEntityType,
  InstitutionStatus,
  PortalUser,
} from '../types/dashboard';
import { InstitutionDetailView } from './InstitutionDetailView';

interface InstitutionsModuleProps {
  portalUser: PortalUser;
  entityType?: InstitutionEntityType;
  units?: DashboardUnitDatabase[];
  onLinkUnitInstitution?: (unitId: string, institution: Institution | null) => Promise<void>;
  onOpenUnit?: (unitId: string) => void;
  onToast: (msg: string) => void;
  onInstitutionsLoaded?: (list: Institution[]) => void;
  initialInstitutionId?: string | null;
  onClearInitialInstitutionId?: () => void;
}

const EMPTY_FORM: UpsertInstitutionInput = {
  entity_type: 'instituicao',
  segmento: '',
  nome_fantasia: '',
  razao_social: '',
  cnpj: '',
  municipio_sede: '',
  uf: 'SC',
  status: 'ativo',
  cnd_alerta_dias_padrao: 30,
  responsavel_legal: '',
  email_contato: '',
  telefone_contato: '',
  observacoes: '',
};

export const InstitutionsModule: React.FC<InstitutionsModuleProps> = ({
  portalUser,
  entityType = 'instituicao',
  units,
  onLinkUnitInstitution,
  onOpenUnit,
  onToast,
  onInstitutionsLoaded,
  initialInstitutionId,
  onClearInitialInstitutionId,
}) => {
  const isPartner = entityType === 'parceiro';
  const EntityIcon = isPartner ? Briefcase : Building2;
  const accentBg = isPartner ? 'bg-[#0e7490]' : 'bg-[#1d4ed8]';
  const accentHoverBg = isPartner ? 'hover:bg-[#155e75]' : 'hover:bg-[#1e40af]';
  const accentBorderHover = isPartner ? 'hover:border-[#0e7490]/55' : 'hover:border-[#1d4ed8]/55';
  const accentFocusBorder = isPartner ? 'focus:border-[#0e7490]' : 'focus:border-[#1d4ed8]';
  const accentText = isPartner ? 'text-[#0e7490]' : 'text-[#1d4ed8]';
  const accentTextHover = isPartner ? 'hover:text-[#0e7490]' : 'hover:text-[#1d4ed8]';
  const headerSurfaceClass = isPartner
    ? 'border-[#0e7490]/25 border-t-4 border-t-[#0e7490] bg-gradient-to-b from-[#ecfeff]/80 to-white'
    : 'border-[#1d4ed8]/25 border-t-4 border-t-[#1d4ed8] bg-gradient-to-b from-[#eff5ff]/90 to-white';
  const kpiSurfaceClass = isPartner
    ? 'border-[#0e7490]/15 bg-[#f2fcfd]'
    : 'border-[#1d4ed8]/15 bg-[#f4f8ff]';
  const filterBorderClass = isPartner ? 'border-[#0e7490]/20' : 'border-[#1d4ed8]/20';
  const titlePlural = isPartner ? 'Clientes e Parceiros' : 'Instituições';
  const labelNew = isPartner ? 'Novo Cliente / Parceiro' : 'Nova Instituição';
  const labelEdit = isPartner ? 'Editar Cliente / Parceiro' : 'Editar Instituição';
  const labelSave = isPartner ? 'Salvar Registro' : 'Salvar Instituição';
  const routePrefix = isPartner ? '/clientes-parceiros' : '/instituicoes';

  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedInstId, setSelectedInstId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | InstitutionStatus>('todos');

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<UpsertInstitutionInput>({
    ...EMPTY_FORM,
    entity_type: entityType,
    segmento: isPartner ? PARTNER_SEGMENT_OPTIONS[0] : '',
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState<Institution | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<Institution | null>(null);

  const globalPerms = useMemo(
    () => getEffectiveInstitutionPermissions(portalUser),
    [portalUser]
  );

  const canCreateInstitution =
    portalUser.role === 'master_admin' || globalPerms.can_manage_institutions;

  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const onInstitutionsLoadedRef = useRef(onInstitutionsLoaded);
  onInstitutionsLoadedRef.current = onInstitutionsLoaded;
  const onClearInitialInstitutionIdRef = useRef(onClearInitialInstitutionId);
  onClearInitialInstitutionIdRef.current = onClearInitialInstitutionId;
  const portalUserRef = useRef(portalUser);
  portalUserRef.current = portalUser;

  useEffect(() => {
    setSelectedInstId(null);
    setSearch('');
    setStatusFilter('todos');
  }, [entityType]);

  const loadInstitutions = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listAuthorizedInstitutions(portalUserRef.current);
      const scoped = data.filter((item) =>
        isPartner ? item.entity_type === 'parceiro' : item.entity_type !== 'parceiro'
      );
      setInstitutions(scoped);
      onInstitutionsLoadedRef.current?.(scoped);
    } catch {
      onToastRef.current(
        isPartner
          ? 'Não foi possível carregar os clientes e parceiros autorizados.'
          : 'Não foi possível carregar as instituições autorizadas.'
      );
    } finally {
      setLoading(false);
    }
  }, [isPartner, portalUser.uid, portalUser.role]);

  useEffect(() => {
    void loadInstitutions();
  }, [loadInstitutions]);

  useEffect(() => {
    if (!initialInstitutionId || loading) return;
    const match = institutions.find((i) => i.id === initialInstitutionId);
    if (match) {
      setSelectedInstId(match.id);
    }
    onClearInitialInstitutionIdRef.current?.();
  }, [initialInstitutionId, institutions, loading]);

  const selectedInstitution = useMemo(
    () => institutions.find((i) => i.id === selectedInstId) || null,
    [institutions, selectedInstId]
  );

  const handleOpenInstitution = (inst: Institution) => {
    setSelectedInstId(inst.id);
    void recordAuditEvent({
      actor: portalUser,
      institution_id: inst.id,
      event_type: 'PAGE_VIEW',
      target_project_or_unit: inst.nome_fantasia,
      target_entity: isPartner ? 'partner' : 'institution',
      target_id: inst.id,
      action_summary: isPartner
        ? `Abertura do painel do cliente/parceiro ${inst.nome_fantasia}.`
        : `Abertura do painel da instituição ${inst.nome_fantasia}.`,
      route: `${routePrefix}/${inst.id}`,
    });
  };

  const openCreateModal = () => {
    setForm({
      ...EMPTY_FORM,
      entity_type: entityType,
      segmento: isPartner ? PARTNER_SEGMENT_OPTIONS[0] : '',
    });
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (inst: Institution) => {
    setForm({
      id: inst.id,
      entity_type: inst.entity_type || entityType,
      segmento: inst.segmento || (isPartner ? PARTNER_SEGMENT_OPTIONS[0] : ''),
      nome_fantasia: inst.nome_fantasia,
      razao_social: inst.razao_social,
      cnpj: inst.cnpj,
      municipio_sede: inst.municipio_sede,
      uf: inst.uf,
      status: inst.status,
      cnd_alerta_dias_padrao: inst.cnd_alerta_dias_padrao,
      responsavel_legal: inst.responsavel_legal || '',
      email_contato: inst.email_contato || '',
      telefone_contato: inst.telefone_contato || '',
      observacoes: inst.observacoes || '',
    });
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.nome_fantasia.trim() || !form.cnpj.trim()) {
      setFormError('Informe o nome fantasia e o CNPJ.');
      return;
    }
    if (form.cnpj.trim().length < 11) {
      setFormError('Informe um CNPJ válido.');
      return;
    }
    setSaving(true);
    try {
      const saved = await saveInstitution(portalUser, {
        ...form,
        entity_type: form.entity_type || entityType,
      });
      const exists = institutions.some((i) => i.id === saved.id);
      const next = (
        exists
          ? institutions.map((i) => (i.id === saved.id ? saved : i))
          : [...institutions, saved]
      ).sort((a, b) => a.nome_fantasia.localeCompare(b.nome_fantasia, 'pt-BR'));
      setInstitutions(next);
      onInstitutionsLoadedRef.current?.(next);
      onToast(
        form.id
          ? isPartner
            ? 'Cliente / parceiro atualizado com sucesso.'
            : 'Instituição atualizada com sucesso.'
          : isPartner
          ? 'Novo cliente / parceiro cadastrado.'
          : 'Nova instituição cadastrada.'
      );
      setFormOpen(false);
    } catch {
      setFormError('Falha ao salvar registro. Verifique suas permissões.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!confirmToggle) return;
    setSaving(true);
    try {
      const updated = await toggleInstitutionStatus(portalUser, confirmToggle);
      const next = institutions.map((i) => (i.id === updated.id ? updated : i));
      setInstitutions(next);
      onInstitutionsLoadedRef.current?.(next);
      onToast(
        updated.status === 'inativo'
          ? `${updated.nome_fantasia} inativado(a).`
          : `${updated.nome_fantasia} reativado(a).`
      );
      setConfirmToggle(null);
    } catch {
      onToast('Erro ao alterar situação do registro.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setSaving(true);
    try {
      await deleteInstitutionRecord(portalUser, confirmDelete);
      const next = institutions.filter((i) => i.id !== confirmDelete.id);
      setInstitutions(next);
      onInstitutionsLoadedRef.current?.(next);
      if (selectedInstId === confirmDelete.id) setSelectedInstId(null);
      onToast(`${confirmDelete.nome_fantasia} excluído(a).`);
      setConfirmDelete(null);
    } catch {
      onToast('Erro ao excluir registro. Verifique se possui permissão de exclusão.');
    } finally {
      setSaving(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return institutions.filter((inst) => {
      if (statusFilter !== 'todos' && inst.status !== statusFilter) return false;
      if (!q) return true;
      return (
        inst.nome_fantasia.toLowerCase().includes(q) ||
        inst.razao_social.toLowerCase().includes(q) ||
        inst.cnpj.toLowerCase().includes(q) ||
        inst.municipio_sede.toLowerCase().includes(q)
      );
    });
  }, [institutions, search, statusFilter]);

  const activeCount = institutions.filter((i) => i.status === 'ativo').length;
  const inactiveCount = institutions.length - activeCount;

  if (selectedInstitution) {
    return (
      <InstitutionDetailView
        institution={selectedInstitution}
        portalUser={portalUser}
        units={units}
        onLinkUnitInstitution={onLinkUnitInstitution}
        onOpenUnit={onOpenUnit}
        onBack={() => setSelectedInstId(null)}
        onToast={onToast}
        onInstitutionUpdated={(updated) => {
          const next = institutions.map((i) => (i.id === updated.id ? updated : i));
          setInstitutions(next);
          onInstitutionsLoadedRef.current?.(next);
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className={`rounded-xl border p-5 sm:p-6 shadow-xs ${headerSurfaceClass}`}>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${accentBg} text-white`}>
              <EntityIcon className="h-5 w-5" />
            </div>
            <div>
              <p className={`text-[11px] font-semibold uppercase tracking-wider ${accentText}`}>
                {isPartner ? 'Módulo Clientes e Parceiros' : 'Módulo Instituições Gestoras'}
              </p>
              <h1 className="mt-0.5 font-display text-2xl font-bold tracking-tight text-slate-900">
                {titlePlural}
              </h1>
              <p className="mt-1 text-xs text-slate-600">
                {isPartner
                  ? 'Empresas privadas, clientes e parceiros com documentação societária, CNDs com semáforo de vigência, contratos e ofícios isolados por empresa.'
                  : 'Gestão documental, CNDs com semáforo de vigência, municípios, contratos e ofícios com isolamento lógico total por instituição.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadInstitutions()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Atualizar
            </button>
            {canCreateInstitution && (
              <button
                type="button"
                onClick={openCreateModal}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg ${accentBg} px-3.5 text-xs font-semibold text-white ${accentHoverBg} cursor-pointer`}
              >
                <Plus className="h-3.5 w-3.5" />
                {labelNew}
              </button>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-slate-200/70 pt-5 sm:grid-cols-3 tabular-nums">
          <div className={`rounded-lg border px-4 py-3 ${kpiSurfaceClass}`}>
            <p className="text-[11px] font-medium text-slate-500">Total Autorizado</p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-900">
              {institutions.length}
            </p>
          </div>
          <div className={`rounded-lg border px-4 py-3 ${kpiSurfaceClass}`}>
            <p className="text-[11px] font-medium text-slate-500">
              {isPartner ? 'Empresas Ativas' : 'Instituições Ativas'}
            </p>
            <p className="mt-1 font-display text-2xl font-bold text-emerald-700">
              {activeCount}
            </p>
          </div>
          <div className={`rounded-lg border px-4 py-3 ${kpiSurfaceClass}`}>
            <p className="text-[11px] font-medium text-slate-500">
              {isPartner ? 'Inativos / Descadastrados' : 'Inativas / Descadastradas'}
            </p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-600">
              {inactiveCount}
            </p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className={`flex flex-col gap-3 rounded-xl border ${filterBorderClass} bg-white p-4 sm:flex-row sm:items-center sm:justify-between`}>
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome fantasia, razão social, CNPJ ou cidade..."
            className={`h-9 w-full rounded-lg border border-slate-300 pr-3 pl-9 text-xs text-slate-900 ${accentFocusBorder} focus:outline-none`}
          />
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
          {(['todos', 'ativo', 'inativo'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                statusFilter === st
                  ? `${accentBg} text-white`
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              {st === 'todos' ? 'Todas' : st === 'ativo' ? 'Ativas' : 'Inativas'}
            </button>
          ))}
        </div>
      </div>

      {/* Cards Grid */}
      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-xs text-slate-500">
          {isPartner
            ? 'Carregando clientes e parceiros autorizados...'
            : 'Carregando instituições autorizadas...'}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <EntityIcon className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-3 text-sm font-semibold text-slate-800">
            {institutions.length === 0
              ? isPartner
                ? 'Nenhum cliente ou parceiro cadastrado ou vinculado ao seu perfil.'
                : 'Nenhuma instituição cadastrada ou vinculada ao seu perfil.'
              : isPartner
              ? 'Nenhum cliente ou parceiro encontrado para os filtros aplicados.'
              : 'Nenhuma instituição encontrada para os filtros aplicados.'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {canCreateInstitution && institutions.length === 0
              ? `Clique em "${labelNew}" para cadastrar o primeiro registro.`
              : 'Ajuste a busca ou solicite vinculação ao Master Admin.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((inst) => {
            const perms = getEffectiveInstitutionPermissions(portalUser, inst.id);
            return (
              <article
                key={inst.id}
                className={`flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 transition-colors ${accentBorderHover}`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate font-display text-base font-bold text-slate-900">
                        {inst.nome_fantasia}
                      </h2>
                      <p className="mt-0.5 truncate text-xs text-slate-500">
                        {inst.razao_social}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-[11px] font-semibold ${
                        inst.status === 'ativo' ? 'text-emerald-700' : 'text-slate-400'
                      }`}
                    >
                      {inst.status === 'ativo' ? (isPartner ? 'Ativo' : 'Ativa') : (isPartner ? 'Inativo' : 'Inativa')}
                    </span>
                  </div>

                  <dl className="mt-4 space-y-1.5 border-t border-slate-100 pt-3 text-xs tabular-nums">
                    {isPartner && inst.segmento && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Segmento</dt>
                        <dd className="font-semibold text-[#0e7490]">{inst.segmento}</dd>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">CNPJ</dt>
                      <dd className="font-mono font-medium text-slate-800">{inst.cnpj}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Sede</dt>
                      <dd className="text-slate-800">
                        {inst.municipio_sede ? `${inst.municipio_sede}/${inst.uf}` : inst.uf}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Alerta padrão CND</dt>
                      <dd className="font-medium text-slate-800">
                        {inst.cnd_alerta_dias_padrao} dia(s)
                      </dd>
                    </div>
                    {inst.responsavel_legal && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Responsável</dt>
                        <dd className="truncate text-slate-800">{inst.responsavel_legal}</dd>
                      </div>
                    )}
                    {units && (
                      <div className="border-t border-slate-100 pt-2">
                        <dt className="text-slate-500 mb-1">
                          {isPartner ? 'Unidades atendidas / vinculadas' : 'Unidades geridas'}
                        </dt>
                        <dd className="text-slate-800">
                          {(() => {
                            const matched = isPartner
                              ? units
                                  .filter((u) => (inst.linked_unit_ids || []).includes(u.id))
                                  .map((u) => ({ unit: u, kind: 'linked' as const }))
                              : units
                                  .map((u) => ({ unit: u, kind: getUnitInstitutionMatch(u, inst) }))
                                  .filter((x): x is { unit: DashboardUnitDatabase; kind: 'linked' | 'suggested' } => x.kind !== null);
                            if (matched.length === 0) {
                              return <span className="text-slate-400">Nenhuma unidade vinculada</span>;
                            }
                            return (
                              <ul className="space-y-1">
                                {matched.map(({ unit: u, kind }) => (
                                  <li key={u.id} className="flex items-center justify-between gap-2">
                                    <span className={`truncate font-semibold ${isPartner ? 'text-[#0e7490]' : 'text-[#1d4ed8]'}`}>
                                      {u.unidade.nome}
                                    </span>
                                    <span className="shrink-0 text-[10px] text-slate-400">
                                      {kind === 'linked' ? 'Vinculada' : 'Mesmo nome'}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            );
                          })()}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>

                <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
                  <button
                    type="button"
                    onClick={() => handleOpenInstitution(inst)}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-lg ${accentBg} px-3.5 text-xs font-semibold text-white ${accentHoverBg} cursor-pointer`}
                  >
                    Acessar Painel
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>

                  {(perms.can_manage_institutions || portalUser.role === 'master_admin') && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(inst)}
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 ${accentTextHover} cursor-pointer`}
                        title={isPartner ? 'Editar cliente / parceiro' : 'Editar instituição'}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmToggle(inst)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-amber-700 cursor-pointer"
                        title={inst.status === 'ativo' ? 'Inativar / descadastrar' : 'Reativar'}
                      >
                        {inst.status === 'ativo' ? (
                          <Lock className="h-3.5 w-3.5" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5" />
                        )}
                      </button>
                      {(portalUser.role === 'master_admin' || perms.can_delete) && (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(inst)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                          title={isPartner ? 'Excluir cliente / parceiro' : 'Excluir instituição'}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal Criar / Editar Instituição */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                {form.id ? labelEdit : labelNew}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="space-y-4 p-5">
              {isPartner && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Segmento / Tipo de Relacionamento
                  </label>
                  <select
                    value={form.segmento || PARTNER_SEGMENT_OPTIONS[0]}
                    onChange={(e) => setForm({ ...form, segmento: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  >
                    {PARTNER_SEGMENT_OPTIONS.map((seg) => (
                      <option key={seg} value={seg}>
                        {seg}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Nome Fantasia *</label>
                  <input
                    required
                    type="text"
                    value={form.nome_fantasia}
                    onChange={(e) => setForm({ ...form, nome_fantasia: e.target.value })}
                    placeholder={
                      isPartner
                        ? 'Ex.: Alpha Serviços Médicos'
                        : 'Ex.: Instituto de Saúde Santa Clara'
                    }
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Razão Social *</label>
                  <input
                    required
                    type="text"
                    value={form.razao_social}
                    onChange={(e) => setForm({ ...form, razao_social: e.target.value })}
                    placeholder="Ex.: Instituto de Saúde Santa Clara LTDA"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">CNPJ *</label>
                  <input
                    required
                    type="text"
                    value={form.cnpj}
                    onChange={(e) => setForm({ ...form, cnpj: e.target.value })}
                    placeholder="00.000.000/0001-00"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-700">Município Sede</label>
                    <input
                      type="text"
                      value={form.municipio_sede}
                      onChange={(e) => setForm({ ...form, municipio_sede: e.target.value })}
                      placeholder="Ex.: Joinville"
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">UF</label>
                    <select
                      value={form.uf}
                      onChange={(e) => setForm({ ...form, uf: e.target.value })}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
                    >
                      {BR_UFS.map((uf) => (
                        <option key={uf} value={uf}>
                          {uf}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Alerta padrão de CNDs (dias)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={form.cnd_alerta_dias_padrao}
                    onChange={(e) =>
                      setForm({ ...form, cnd_alerta_dias_padrao: Number(e.target.value) || 30 })
                    }
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Situação</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as InstitutionStatus })}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  >
                    <option value="ativo">Ativa</option>
                    <option value="inativo">Inativa / Descadastrada</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Responsável Legal</label>
                  <input
                    type="text"
                    value={form.responsavel_legal}
                    onChange={(e) => setForm({ ...form, responsavel_legal: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">E-mail de Contato</label>
                  <input
                    type="email"
                    value={form.email_contato}
                    onChange={(e) => setForm({ ...form, email_contato: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Observações</label>
                <textarea
                  rows={2}
                  value={form.observacoes}
                  onChange={(e) => setForm({ ...form, observacoes: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-900"
                />
              </div>

              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="h-9 rounded-lg border border-slate-200 px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className={`h-9 rounded-lg ${accentBg} px-4 text-xs font-semibold text-white ${accentHoverBg} disabled:opacity-60 cursor-pointer`}
                >
                  {saving ? 'Salvando...' : labelSave}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmação de Inativação / Reativação */}
      {confirmToggle && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">
              {confirmToggle.status === 'ativo'
                ? isPartner
                  ? 'Inativar cliente / parceiro?'
                  : 'Inativar instituição?'
                : isPartner
                ? 'Reativar cliente / parceiro?'
                : 'Reativar instituição?'}
            </h3>
            <p className="text-xs text-slate-600">
              {confirmToggle.status === 'ativo'
                ? `"${confirmToggle.nome_fantasia}" será marcado(a) como inativo(a)/descadastrado(a). Nenhum documento, CND, contrato ou ofício será apagado, e a ação ficará registrada em auditoria.`
                : `"${confirmToggle.nome_fantasia}" voltará a aparecer como ativo(a) para os usuários autorizados.`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmToggle(null)}
                className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmToggle()}
                className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Processando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmação de Exclusão */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold text-red-800">
              {isPartner ? 'Excluir cliente / parceiro?' : 'Excluir instituição?'}
            </h3>
            <p className="text-xs text-slate-600">
              Confirma a exclusão do registro principal de{' '}
              <strong>{confirmDelete.nome_fantasia}</strong>? Esta ação é registrada na trilha de auditoria imutável.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmDelete()}
                className="h-9 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Excluindo...' : 'Excluir definitivamente'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
