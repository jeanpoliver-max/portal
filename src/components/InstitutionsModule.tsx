import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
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
  UpsertInstitutionInput,
  deleteInstitutionRecord,
  listAuthorizedInstitutions,
  saveInstitution,
  toggleInstitutionStatus,
} from '../services/institutions';
import { getEffectiveInstitutionPermissions } from '../services/rbac';
import { Institution, InstitutionStatus, PortalUser } from '../types/dashboard';
import { InstitutionDetailView } from './InstitutionDetailView';

interface InstitutionsModuleProps {
  portalUser: PortalUser;
  onToast: (msg: string) => void;
  onInstitutionsLoaded?: (list: Institution[]) => void;
}

const EMPTY_FORM: UpsertInstitutionInput = {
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
  onToast,
  onInstitutionsLoaded,
}) => {
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedInstId, setSelectedInstId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | InstitutionStatus>('todos');

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<UpsertInstitutionInput>(EMPTY_FORM);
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

  const loadInstitutions = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listAuthorizedInstitutions(portalUser);
      setInstitutions(data);
      onInstitutionsLoaded?.(data);
    } catch {
      onToast('Não foi possível carregar as instituições autorizadas.');
    } finally {
      setLoading(false);
    }
  }, [onInstitutionsLoaded, onToast, portalUser]);

  useEffect(() => {
    void loadInstitutions();
  }, [loadInstitutions]);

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
      target_entity: 'institution',
      target_id: inst.id,
      action_summary: `Abertura do painel da instituição ${inst.nome_fantasia}.`,
      route: `/instituicoes/${inst.id}`,
    });
  };

  const openCreateModal = () => {
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (inst: Institution) => {
    setForm({
      id: inst.id,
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
      setFormError('Informe o nome fantasia e o CNPJ da instituição.');
      return;
    }
    if (form.cnpj.trim().length < 11) {
      setFormError('Informe um CNPJ válido.');
      return;
    }
    setSaving(true);
    try {
      const saved = await saveInstitution(portalUser, form);
      setInstitutions((prev) => {
        const exists = prev.some((i) => i.id === saved.id);
        const next = exists
          ? prev.map((i) => (i.id === saved.id ? saved : i))
          : [...prev, saved];
        return next.sort((a, b) => a.nome_fantasia.localeCompare(b.nome_fantasia, 'pt-BR'));
      });
      onToast(form.id ? 'Instituição atualizada com sucesso.' : 'Nova instituição cadastrada.');
      setFormOpen(false);
    } catch {
      setFormError('Falha ao salvar instituição. Verifique suas permissões.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!confirmToggle) return;
    setSaving(true);
    try {
      const updated = await toggleInstitutionStatus(portalUser, confirmToggle);
      setInstitutions((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      onToast(
        updated.status === 'inativo'
          ? `Instituição ${updated.nome_fantasia} inativada.`
          : `Instituição ${updated.nome_fantasia} reativada.`
      );
      setConfirmToggle(null);
    } catch {
      onToast('Erro ao alterar situação da instituição.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setSaving(true);
    try {
      await deleteInstitutionRecord(portalUser, confirmDelete);
      setInstitutions((prev) => prev.filter((i) => i.id !== confirmDelete.id));
      if (selectedInstId === confirmDelete.id) setSelectedInstId(null);
      onToast(`Instituição ${confirmDelete.nome_fantasia} excluída.`);
      setConfirmDelete(null);
    } catch {
      onToast('Erro ao excluir instituição. Verifique se possui permissão de exclusão.');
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
        onBack={() => setSelectedInstId(null)}
        onToast={onToast}
        onInstitutionUpdated={(updated) =>
          setInstitutions((prev) => prev.map((i) => (i.id === updated.id ? updated : i)))
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#00609e] text-white">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                Instituições
              </h1>
              <p className="mt-1 text-xs text-slate-600">
                Gestão documental, CNDs com semáforo de vigência, municípios, contratos e ofícios com isolamento lógico total por instituição.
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
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Nova Instituição
              </button>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-slate-100 pt-5 sm:grid-cols-3 tabular-nums">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
            <p className="text-[11px] font-medium text-slate-500">Total Autorizado</p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-900">
              {institutions.length}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
            <p className="text-[11px] font-medium text-slate-500">Instituições Ativas</p>
            <p className="mt-1 font-display text-2xl font-bold text-emerald-700">
              {activeCount}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
            <p className="text-[11px] font-medium text-slate-500">Inativas / Descadastradas</p>
            <p className="mt-1 font-display text-2xl font-bold text-slate-600">
              {inactiveCount}
            </p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome fantasia, razão social, CNPJ ou cidade..."
            className="h-9 w-full rounded-lg border border-slate-300 pr-3 pl-9 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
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
                  ? 'bg-[#00609e] text-white'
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
          Carregando instituições autorizadas...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Building2 className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-3 text-sm font-semibold text-slate-800">
            {institutions.length === 0
              ? 'Nenhuma instituição cadastrada ou vinculada ao seu perfil.'
              : 'Nenhuma instituição encontrada para os filtros aplicados.'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {canCreateInstitution && institutions.length === 0
              ? 'Clique em "Nova Instituição" para cadastrar o primeiro cliente.'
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
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-[#00609e]/50"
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
                      {inst.status === 'ativo' ? 'Ativa' : 'Inativa'}
                    </span>
                  </div>

                  <dl className="mt-4 space-y-1.5 border-t border-slate-100 pt-3 text-xs tabular-nums">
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
                  </dl>
                </div>

                <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
                  <button
                    type="button"
                    onClick={() => handleOpenInstitution(inst)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
                  >
                    Acessar Painel
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>

                  {(perms.can_manage_institutions || portalUser.role === 'master_admin') && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(inst)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-[#00609e] cursor-pointer"
                        title="Editar instituição"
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
                          title="Excluir instituição"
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
                {form.id ? 'Editar Instituição' : 'Nova Instituição'}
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
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Nome Fantasia *</label>
                  <input
                    required
                    type="text"
                    value={form.nome_fantasia}
                    onChange={(e) => setForm({ ...form, nome_fantasia: e.target.value })}
                    placeholder="Ex.: Instituto de Saúde Santa Clara"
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
                  className="h-9 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Salvando...' : 'Salvar Instituição'}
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
              {confirmToggle.status === 'ativo' ? 'Inativar instituição?' : 'Reativar instituição?'}
            </h3>
            <p className="text-xs text-slate-600">
              {confirmToggle.status === 'ativo'
                ? `A instituição "${confirmToggle.nome_fantasia}" será marcada como inativa/descadastrada. Nenhum documento, CND, município, contrato ou ofício será apagado, e a ação ficará registrada em auditoria.`
                : `A instituição "${confirmToggle.nome_fantasia}" voltará a aparecer como ativa para os usuários autorizados.`}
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
              Excluir instituição?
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
