import React, { useMemo, useState } from 'react';
import {
  Building2,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Link2,
  Lock,
  Plus,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { recordAuditEvent } from '../services/auditLogs';
import {
  downloadInstitutionAttachment,
  formatFileSize,
  validateInstitutionFile,
} from '../services/institutionFiles';
import {
  BR_UFS,
  MUNICIPALITY_STATUS_OPTIONS,
  OFFICIAL_LETTER_STATUS_OPTIONS,
  deleteInstitutionContract,
  deleteMunicipality,
  deleteOfficialLetter,
  evaluateContractStatus,
  getTodaySaoPauloIso,
  getUnitInstitutionMatch,
  inactivateMunicipality,
  saveInstitutionContract,
  saveMunicipality,
  saveOfficialLetter,
} from '../services/institutions';
import {
  DashboardUnitDatabase,
  Institution,
  InstitutionContract,
  InstitutionContractStatus,
  InstitutionPermissions,
  Municipality,
  MunicipalityStatus,
  OfficialLetter,
  OfficialLetterStatus,
  PortalUser,
} from '../types/dashboard';

function formatBrDate(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function formatBrl(val?: number | null): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
}

// ============================================================
// ABA: MUNICÍPIOS
// ============================================================

interface MunicipalitiesTabProps {
  institution: Institution;
  portalUser: PortalUser;
  perms: InstitutionPermissions;
  units?: DashboardUnitDatabase[];
  onLinkUnitInstitution?: (unitId: string, institution: Institution | null) => Promise<void>;
  onOpenUnit?: (unitId: string) => void;
  municipalities: Municipality[];
  contracts: InstitutionContract[];
  letters: OfficialLetter[];
  onChanged: () => Promise<void>;
  onJumpToContracts: (municipalityId: string) => void;
  onJumpToLetters: (municipalityId: string) => void;
  onToast: (msg: string) => void;
}

export const MunicipalitiesTab: React.FC<MunicipalitiesTabProps> = ({
  institution,
  portalUser,
  perms,
  units,
  onLinkUnitInstitution,
  onOpenUnit,
  municipalities,
  contracts,
  letters,
  onChanged,
  onJumpToContracts,
  onJumpToLetters,
  onToast,
}) => {
  const [unitToLink, setUnitToLink] = useState('');
  const [linkingUnit, setLinkingUnit] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'todos' | MunicipalityStatus>('todos');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Municipality | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Municipality | null>(null);
  const [saving, setSaving] = useState(false);

  const [nome, setNome] = useState('');
  const [uf, setUf] = useState('SC');
  const [esfera, setEsfera] = useState('Secretaria Municipal de Saúde');
  const [status, setStatus] = useState<MunicipalityStatus>('Aguardando Retorno');
  const [dataProtocolo, setDataProtocolo] = useState('');
  const [dataQualificacao, setDataQualificacao] = useState('');
  const [numeroProcesso, setNumeroProcesso] = useState('');
  const [observacoes, setObservacoes] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const canEdit = perms.can_manage_municipalities;
  const canLinkUnits =
    Boolean(onLinkUnitInstitution) &&
    (portalUser.role === 'master_admin' || perms.can_manage_institutions);

  const matchedUnits = useMemo(() => {
    if (!units || institution.entity_type === 'parceiro') return [];
    return units
      .map((u) => ({ unit: u, match: getUnitInstitutionMatch(u, institution) }))
      .filter((x): x is { unit: DashboardUnitDatabase; match: 'linked' | 'suggested' } => x.match !== null);
  }, [institution, units]);

  const availableUnitsToLink = useMemo(() => {
    if (!units || institution.entity_type === 'parceiro') return [];
    return units.filter((u) => getUnitInstitutionMatch(u, institution) !== 'linked');
  }, [institution, units]);

  const handleLinkSelectedUnit = async (targetUnitId: string) => {
    if (!onLinkUnitInstitution || !targetUnitId) return;
    setLinkingUnit(true);
    try {
      await onLinkUnitInstitution(targetUnitId, institution);
      setUnitToLink('');
    } finally {
      setLinkingUnit(false);
    }
  };

  const handleUnlinkUnit = async (targetUnitId: string) => {
    if (!onLinkUnitInstitution) return;
    setLinkingUnit(true);
    try {
      await onLinkUnitInstitution(targetUnitId, null);
    } finally {
      setLinkingUnit(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return municipalities.filter((m) => {
      if (statusFilter !== 'todos' && m.status !== statusFilter) return false;
      if (!q) return true;
      return (
        m.nome.toLowerCase().includes(q) ||
        m.uf.toLowerCase().includes(q) ||
        (m.numero_processo || '').toLowerCase().includes(q) ||
        m.esfera_orgao.toLowerCase().includes(q)
      );
    });
  }, [municipalities, search, statusFilter]);

  const openCreate = () => {
    setEditing(null);
    setNome('');
    setUf('SC');
    setEsfera('Secretaria Municipal de Saúde');
    setStatus('Aguardando Retorno');
    setDataProtocolo('');
    setDataQualificacao('');
    setNumeroProcesso('');
    setObservacoes('');
    setFile(null);
    setModalOpen(true);
  };

  const openEdit = (m: Municipality) => {
    setEditing(m);
    setNome(m.nome);
    setUf(m.uf);
    setEsfera(m.esfera_orgao);
    setStatus(m.status);
    setDataProtocolo(m.data_protocolo || '');
    setDataQualificacao(m.data_qualificacao || '');
    setNumeroProcesso(m.numero_processo || '');
    setObservacoes(m.observacoes || '');
    setFile(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nome.trim()) return;
    if (file) {
      const err = validateInstitutionFile(file);
      if (err) {
        onToast(err);
        return;
      }
    }
    setSaving(true);
    try {
      await saveMunicipality(portalUser, institution, {
        id: editing?.id,
        nome,
        uf,
        esfera_orgao: esfera,
        status,
        data_protocolo: dataProtocolo,
        data_qualificacao: dataQualificacao,
        numero_processo: numeroProcesso,
        observacoes,
        file,
      });
      await onChanged();
      setModalOpen(false);
      onToast(editing ? 'Município atualizado.' : 'Município cadastrado.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar município.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = async (m: Municipality) => {
    if (!perms.can_download) {
      onToast('Seu perfil não possui permissão de download.');
      return;
    }
    try {
      await downloadInstitutionAttachment({
        institutionId: institution.id,
        subcollection: 'municipalities',
        docId: m.id,
        attachment: m,
      });
      await recordAuditEvent({
        actor: portalUser,
        institution_id: institution.id,
        event_type: 'FILE_DOWNLOAD',
        target_project_or_unit: institution.nome_fantasia,
        target_entity: 'municipality',
        target_id: m.id,
        action_summary: `Download de anexo do município ${m.nome}/${m.uf} (${m.file_name}).`,
      });
    } catch {
      onToast('Não foi possível baixar o anexo.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Bloco: Unidades Geridas por esta Instituição */}
      {institution.entity_type !== 'parceiro' && units && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-[#00609e]" />
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Unidades Geridas por esta Instituição ({matchedUnits.length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Vincule as unidades de saúde operadas por <strong>{institution.nome_fantasia}</strong>.
                  O vínculo também aparece e pode ser alterado no cadastro de cada unidade.
                </p>
              </div>
            </div>

            {canLinkUnits && availableUnitsToLink.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={unitToLink}
                  onChange={(e) => setUnitToLink(e.target.value)}
                  className="h-9 min-w-[210px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                >
                  <option value="">Selecionar unidade para vincular...</option>
                  {availableUnitsToLink.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.unidade.nome} ({u.unidade.municipio})
                      {u.unidade.gestora && u.unidade.institution_id ? ` — atual: ${u.unidade.gestora}` : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!unitToLink || linkingUnit}
                  onClick={() => void handleLinkSelectedUnit(unitToLink)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-50 cursor-pointer"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Vincular Unidade
                </button>
              </div>
            )}
          </div>

          {matchedUnits.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-4 py-5 text-center text-xs text-slate-500">
              Nenhuma unidade vinculada a esta instituição ainda. Selecione uma unidade no campo acima para associar.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="px-4 py-2.5">Unidade</th>
                    <th className="px-4 py-2.5">Município / UF</th>
                    <th className="px-4 py-2.5">Competência</th>
                    <th className="px-4 py-2.5">Vínculo</th>
                    <th className="px-4 py-2.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matchedUnits.map(({ unit, match }) => (
                    <tr key={unit.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-semibold text-slate-900">
                        {unit.unidade.nome}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {unit.unidade.municipio}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {unit.unidade.competencia_destaque}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {match === 'linked' ? (
                          <span className="text-[11px] font-semibold text-emerald-700">
                            Vinculada
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-amber-700">
                            Sugestão por nome
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {match === 'suggested' && canLinkUnits && (
                            <button
                              type="button"
                              disabled={linkingUnit}
                              onClick={() => void handleLinkSelectedUnit(unit.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                            >
                              <Link2 className="h-3 w-3" />
                              Confirmar
                            </button>
                          )}
                          {onOpenUnit && (
                            <button
                              type="button"
                              onClick={() => onOpenUnit(unit.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-semibold text-[#00609e] hover:bg-slate-50 cursor-pointer"
                            >
                              <ExternalLink className="h-3 w-3" />
                              Abrir painel
                            </button>
                          )}
                          {match === 'linked' && canLinkUnits && (
                            <button
                              type="button"
                              disabled={linkingUnit}
                              onClick={() => void handleUnlinkUnit(unit.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-medium text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                              title="Desvincular unidade desta instituição"
                            >
                              <Unlink className="h-3 w-3" />
                              Desvincular
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar município, UF ou processo..."
            className="h-9 w-full max-w-xs rounded-lg border border-slate-300 px-3 text-xs"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'todos' | MunicipalityStatus)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
          >
            <option value="todos">Todos os status ({municipalities.length})</option>
            {MUNICIPALITY_STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st} ({municipalities.filter((m) => m.status === st).length})
              </option>
            ))}
          </select>
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Município
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">
            Nenhum município encontrado para os filtros atuais.
          </p>
        ) : (
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-4 py-3">Município / Órgão</th>
                <th className="px-4 py-3">Situação</th>
                <th className="px-4 py-3">Protocolo / Qualificação</th>
                <th className="px-4 py-3">Processo / Decreto</th>
                <th className="px-4 py-3">Vínculos</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((m) => {
                const ctrCount = contracts.filter((c) => c.municipality_id === m.id).length;
                const letCount = letters.filter((l) => l.municipality_id === m.id).length;
                const statusColor =
                  m.status === 'Ativo (Com Contrato)' || m.status === 'Qualificado'
                    ? 'text-emerald-700'
                    : m.status === 'Aguardando Retorno'
                    ? 'text-amber-700'
                    : 'text-slate-500';
                return (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">
                        {m.nome}/{m.uf}
                      </p>
                      <p className="text-[11px] text-slate-500">{m.esfera_orgao}</p>
                    </td>
                    <td className={`px-4 py-3 font-semibold ${statusColor}`}>{m.status}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-700">
                      <p>Prot.: {formatBrDate(m.data_protocolo)}</p>
                      <p>Qual.: {formatBrDate(m.data_qualificacao)}</p>
                    </td>
                    <td className="px-4 py-3 text-[11px] text-slate-700">
                      {m.numero_processo || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => onJumpToContracts(m.id)}
                          className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-[#00609e] hover:bg-slate-100 cursor-pointer"
                        >
                          {ctrCount} contrato(s)
                        </button>
                        <button
                          type="button"
                          onClick={() => onJumpToLetters(m.id)}
                          className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          {letCount} ofício(s)
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {m.file_name && perms.can_download && (
                          <button
                            type="button"
                            onClick={() => void handleDownload(m)}
                            className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-[#00609e] cursor-pointer"
                            title={`Baixar ${m.file_name}`}
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(m)}
                              className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-[#00609e] cursor-pointer"
                              title="Editar município"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            {m.status !== 'Inativo / Descadastrado' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await inactivateMunicipality(portalUser, institution, m);
                                  await onChanged();
                                  onToast(`Município ${m.nome}/${m.uf} inativado.`);
                                }}
                                className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-amber-700 cursor-pointer"
                                title="Inativar / descadastrar"
                              >
                                <Lock className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </>
                        )}
                        {perms.can_delete && (
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(m)}
                            className="rounded border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                            title="Excluir município"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editing ? 'Editar Município' : 'Novo Município'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="cursor-pointer p-1">
                <X className="h-4 w-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5 p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">Município *</label>
                  <input
                    required
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Ex.: Balneário Barra do Sul"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">UF *</label>
                  <select
                    value={uf}
                    onChange={(e) => setUf(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs"
                  >
                    {BR_UFS.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Esfera / Órgão</label>
                  <input
                    value={esfera}
                    onChange={(e) => setEsfera(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Status da Qualificação</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as MunicipalityStatus)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    {MUNICIPALITY_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Data de Protocolo / Envio</label>
                  <input
                    type="date"
                    value={dataProtocolo}
                    onChange={(e) => setDataProtocolo(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Data de Qualificação</label>
                  <input
                    type="date"
                    value={dataQualificacao}
                    onChange={(e) => setDataQualificacao(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Nº Processo / Decreto / Portaria</label>
                <input
                  value={numeroProcesso}
                  onChange={(e) => setNumeroProcesso(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Observações</label>
                <textarea
                  rows={2}
                  value={observacoes}
                  onChange={(e) => setObservacoes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs"
                />
              </div>
              {perms.can_upload && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Anexo opcional (Decreto / Protocolo — PDF, DOCX, JPG)
                  </label>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                    className="mt-1 block w-full text-xs text-slate-600"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={saving} className="h-9 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white cursor-pointer disabled:opacity-60">
                  {saving ? 'Salvando...' : 'Salvar Município'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold text-red-800">Excluir município?</h3>
            <p className="text-xs text-slate-600">
              Confirma a exclusão de <strong>{confirmDelete.nome}/{confirmDelete.uf}</strong>? A ação será registrada em <code>audit_logs</code>.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDelete(null)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs cursor-pointer">
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await deleteMunicipality(portalUser, institution, confirmDelete);
                    await onChanged();
                    setConfirmDelete(null);
                    onToast('Município excluído.');
                  } finally {
                    setSaving(false);
                  }
                }}
                className="h-9 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white cursor-pointer"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================
// ABA: CONTRATOS POR MUNICÍPIO
// ============================================================

interface ContractsTabProps {
  institution: Institution;
  portalUser: PortalUser;
  perms: InstitutionPermissions;
  municipalities: Municipality[];
  contracts: InstitutionContract[];
  initialMunicipalityFilter: string;
  onChanged: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const ContractsTab: React.FC<ContractsTabProps> = ({
  institution,
  portalUser,
  perms,
  municipalities,
  contracts,
  initialMunicipalityFilter,
  onChanged,
  onToast,
}) => {
  const [munFilter, setMunFilter] = useState(initialMunicipalityFilter || 'todos');
  const [statusFilter, setStatusFilter] = useState<'todos' | InstitutionContractStatus>('todos');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InstitutionContract | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<InstitutionContract | null>(null);
  const [saving, setSaving] = useState(false);

  const [municipalityId, setMunicipalityId] = useState('');
  const [numeroContrato, setNumeroContrato] = useState('');
  const [objeto, setObjeto] = useState('');
  const [dataInicio, setDataInicio] = useState(getTodaySaoPauloIso());
  const [dataFim, setDataFim] = useState(getTodaySaoPauloIso());
  const [diasAlerta, setDiasAlerta] = useState(30);
  const [valorGlobal, setValorGlobal] = useState('');
  const [valorMensal, setValorMensal] = useState('');
  const [statusManual, setStatusManual] = useState<'Ativo' | 'Rescindido'>('Ativo');
  const [observacoes, setObservacoes] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const canEdit = perms.can_manage_contracts;

  const enriched = useMemo(
    () => contracts.map((c) => ({ contract: c, evalStatus: evaluateContractStatus(c) })),
    [contracts]
  );

  const filtered = useMemo(() => {
    return enriched.filter(({ contract, evalStatus }) => {
      if (munFilter !== 'todos' && contract.municipality_id !== munFilter) return false;
      if (statusFilter !== 'todos' && evalStatus.status !== statusFilter) return false;
      return true;
    });
  }, [enriched, munFilter, statusFilter]);

  const openCreate = () => {
    setEditing(null);
    setMunicipalityId(munFilter !== 'todos' ? munFilter : municipalities[0]?.id || '');
    setNumeroContrato('');
    setObjeto('');
    setDataInicio(getTodaySaoPauloIso());
    setDataFim(getTodaySaoPauloIso());
    setDiasAlerta(institution.cnd_alerta_dias_padrao || 30);
    setValorGlobal('');
    setValorMensal('');
    setStatusManual('Ativo');
    setObservacoes('');
    setFile(null);
    setModalOpen(true);
  };

  const openEdit = (c: InstitutionContract) => {
    setEditing(c);
    setMunicipalityId(c.municipality_id);
    setNumeroContrato(c.numero_contrato);
    setObjeto(c.objeto);
    setDataInicio(c.data_inicio);
    setDataFim(c.data_fim);
    setDiasAlerta(c.dias_para_alerta);
    setValorGlobal(c.valor_global != null ? String(c.valor_global) : '');
    setValorMensal(c.valor_mensal != null ? String(c.valor_mensal) : '');
    setStatusManual(c.status_manual);
    setObservacoes(c.observacoes || '');
    setFile(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const mun = municipalities.find((m) => m.id === municipalityId);
    if (!mun) {
      onToast('Cadastre e selecione um município primeiro.');
      return;
    }
    if (file) {
      const err = validateInstitutionFile(file);
      if (err) {
        onToast(err);
        return;
      }
    }
    setSaving(true);
    try {
      await saveInstitutionContract(portalUser, institution, {
        id: editing?.id,
        municipality_id: mun.id,
        municipality_nome: `${mun.nome}/${mun.uf}`,
        numero_contrato: numeroContrato,
        objeto,
        data_inicio: dataInicio,
        data_fim: dataFim,
        dias_para_alerta: diasAlerta,
        valor_global: valorGlobal.trim() ? Number(valorGlobal.replace(',', '.')) : null,
        valor_mensal: valorMensal.trim() ? Number(valorMensal.replace(',', '.')) : null,
        status_manual: statusManual,
        observacoes,
        file,
      });
      await onChanged();
      setModalOpen(false);
      onToast(editing ? 'Contrato atualizado.' : 'Contrato cadastrado.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar contrato.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={munFilter}
            onChange={(e) => setMunFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
          >
            <option value="todos">Todos os municípios</option>
            {municipalities.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nome}/{m.uf}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'todos' | InstitutionContractStatus)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
          >
            <option value="todos">Todos os status</option>
            <option value="Vigente">Vigente</option>
            <option value="A Vencer">A Vencer</option>
            <option value="Encerrado">Encerrado</option>
            <option value="Rescindido">Rescindido</option>
          </select>
        </div>

        {canEdit && (
          <button
            type="button"
            disabled={municipalities.length === 0}
            onClick={openCreate}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Contrato
          </button>
        )}
      </div>

      {municipalities.length === 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          Cadastre ao menos um município na aba <strong>Municípios</strong> para vincular contratos.
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">
            Nenhum contrato encontrado para os filtros aplicados.
          </p>
        ) : (
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-4 py-3">Nº Contrato / Município</th>
                <th className="px-4 py-3">Objeto</th>
                <th className="px-4 py-3">Vigência</th>
                <th className="px-4 py-3">Valores</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map(({ contract: c, evalStatus }) => {
                const dotClass =
                  evalStatus.level === 'verde'
                    ? 'bg-emerald-500'
                    : evalStatus.level === 'amarelo'
                    ? 'bg-amber-500'
                    : 'bg-red-500';
                const textClass =
                  evalStatus.level === 'verde'
                    ? 'text-emerald-700'
                    : evalStatus.level === 'amarelo'
                    ? 'text-amber-700'
                    : 'text-red-700';
                return (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{c.numero_contrato}</p>
                      <p className="text-[11px] text-slate-500">{c.municipality_nome}</p>
                    </td>
                    <td className="max-w-xs px-4 py-3 text-slate-700">{c.objeto}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                      {formatBrDate(c.data_inicio)} → {formatBrDate(c.data_fim)}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-slate-700 whitespace-nowrap">
                      <p>Global: {formatBrl(c.valor_global)}</p>
                      <p>Mensal: {formatBrl(c.valor_mensal)}</p>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1.5 font-semibold ${textClass}`}>
                        <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                        {evalStatus.status}
                      </span>
                      <p className="mt-0.5 text-[10px] text-slate-500">{evalStatus.hint}</p>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {c.file_name && perms.can_download && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await downloadInstitutionAttachment({
                                  institutionId: institution.id,
                                  subcollection: 'contracts',
                                  docId: c.id,
                                  attachment: c,
                                });
                                await recordAuditEvent({
                                  actor: portalUser,
                                  institution_id: institution.id,
                                  event_type: 'FILE_DOWNLOAD',
                                  target_project_or_unit: institution.nome_fantasia,
                                  target_entity: 'institution_contract',
                                  target_id: c.id,
                                  action_summary: `Download de contrato ${c.numero_contrato} (${c.file_name}).`,
                                });
                              } catch {
                                onToast('Falha ao baixar arquivo do contrato.');
                              }
                            }}
                            className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-[#00609e] cursor-pointer"
                            title={`Baixar ${c.file_name} (${formatFileSize(c.file_size)})`}
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-[#00609e] cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {perms.can_delete && (
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(c)}
                            className="rounded border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editing ? 'Editar Contrato' : 'Novo Contrato'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="cursor-pointer p-1">
                <X className="h-4 w-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5 p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Município *</label>
                  <select
                    required
                    value={municipalityId}
                    onChange={(e) => setMunicipalityId(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    {municipalities.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nome}/{m.uf}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Nº Contrato / Termo de Colaboração *
                  </label>
                  <input
                    required
                    value={numeroContrato}
                    onChange={(e) => setNumeroContrato(e.target.value)}
                    placeholder="Ex.: Termo nº 014/2026"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Objeto / Serviço *</label>
                <textarea
                  required
                  rows={2}
                  value={objeto}
                  onChange={(e) => setObjeto(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Data de Início *</label>
                  <input
                    required
                    type="date"
                    value={dataInicio}
                    onChange={(e) => setDataInicio(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Data de Término *</label>
                  <input
                    required
                    type="date"
                    value={dataFim}
                    onChange={(e) => setDataFim(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Alerta (dias)</label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={diasAlerta}
                    onChange={(e) => setDiasAlerta(Number(e.target.value) || 30)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Valor Global (R$)</label>
                  <input
                    value={valorGlobal}
                    onChange={(e) => setValorGlobal(e.target.value)}
                    placeholder="Opcional"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Valor Mensal (R$)</label>
                  <input
                    value={valorMensal}
                    onChange={(e) => setValorMensal(e.target.value)}
                    placeholder="Opcional"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Situação Manual</label>
                  <select
                    value={statusManual}
                    onChange={(e) => setStatusManual(e.target.value as 'Ativo' | 'Rescindido')}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    <option value="Ativo">Ativo (semáforo automático)</option>
                    <option value="Rescindido">Rescindido</option>
                  </select>
                </div>
              </div>
              {perms.can_upload && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    PDF do Contrato / Aditivos
                  </label>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                    className="mt-1 block w-full text-xs text-slate-600"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={saving} className="h-9 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white cursor-pointer disabled:opacity-60">
                  {saving ? 'Salvando...' : 'Salvar Contrato'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold text-red-800">Excluir contrato?</h3>
            <p className="text-xs text-slate-600">
              Confirma a exclusão do contrato <strong>{confirmDelete.numero_contrato}</strong>?
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDelete(null)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs cursor-pointer">Cancelar</button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await deleteInstitutionContract(portalUser, institution, confirmDelete);
                    await onChanged();
                    setConfirmDelete(null);
                    onToast('Contrato excluído.');
                  } finally {
                    setSaving(false);
                  }
                }}
                className="h-9 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white cursor-pointer"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================
// ABA: OFÍCIOS
// ============================================================

interface OfficialLettersTabProps {
  institution: Institution;
  portalUser: PortalUser;
  perms: InstitutionPermissions;
  municipalities: Municipality[];
  contracts: InstitutionContract[];
  letters: OfficialLetter[];
  initialMunicipalityFilter: string;
  onChanged: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const OfficialLettersTab: React.FC<OfficialLettersTabProps> = ({
  institution,
  portalUser,
  perms,
  municipalities,
  contracts,
  letters,
  initialMunicipalityFilter,
  onChanged,
  onToast,
}) => {
  const [munFilter, setMunFilter] = useState(initialMunicipalityFilter || 'todos');
  const [statusFilter, setStatusFilter] = useState<'todos' | OfficialLetterStatus>('todos');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<OfficialLetter | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<OfficialLetter | null>(null);
  const [saving, setSaving] = useState(false);

  const [municipalityId, setMunicipalityId] = useState('');
  const [contractId, setContractId] = useState('');
  const [numeroAno, setNumeroAno] = useState('');
  const [dataEmissao, setDataEmissao] = useState(getTodaySaoPauloIso());
  const [assunto, setAssunto] = useState('');
  const [destinatario, setDestinatario] = useState('');
  const [status, setStatus] = useState<OfficialLetterStatus>('Enviado');
  const [observacoes, setObservacoes] = useState('');
  const [letterFile, setLetterFile] = useState<File | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);

  const canEdit = perms.can_manage_letters;

  const filtered = useMemo(() => {
    return letters.filter((l) => {
      if (munFilter !== 'todos' && l.municipality_id !== munFilter) return false;
      if (statusFilter !== 'todos' && l.status !== statusFilter) return false;
      return true;
    });
  }, [letters, munFilter, statusFilter]);

  const availableContractsForMun = useMemo(
    () => contracts.filter((c) => c.municipality_id === municipalityId),
    [contracts, municipalityId]
  );

  const openCreate = () => {
    setEditing(null);
    setMunicipalityId(munFilter !== 'todos' ? munFilter : municipalities[0]?.id || '');
    setContractId('');
    setNumeroAno('');
    setDataEmissao(getTodaySaoPauloIso());
    setAssunto('');
    setDestinatario('');
    setStatus('Enviado');
    setObservacoes('');
    setLetterFile(null);
    setProofFile(null);
    setModalOpen(true);
  };

  const openEdit = (l: OfficialLetter) => {
    setEditing(l);
    setMunicipalityId(l.municipality_id);
    setContractId(l.contract_id || '');
    setNumeroAno(l.numero_ano);
    setDataEmissao(l.data_emissao);
    setAssunto(l.assunto);
    setDestinatario(l.destinatario);
    setStatus(l.status);
    setObservacoes(l.observacoes || '');
    setLetterFile(null);
    setProofFile(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const mun = municipalities.find((m) => m.id === municipalityId);
    if (!mun) {
      onToast('Selecione um município.');
      return;
    }
    if (letterFile) {
      const err = validateInstitutionFile(letterFile);
      if (err) { onToast(err); return; }
    }
    if (proofFile) {
      const err = validateInstitutionFile(proofFile);
      if (err) { onToast(err); return; }
    }
    const ctr = contracts.find((c) => c.id === contractId);
    setSaving(true);
    try {
      await saveOfficialLetter(portalUser, institution, {
        id: editing?.id,
        municipality_id: mun.id,
        municipality_nome: `${mun.nome}/${mun.uf}`,
        contract_id: ctr?.id || null,
        contract_numero: ctr?.numero_contrato || null,
        numero_ano: numeroAno,
        data_emissao: dataEmissao,
        assunto,
        destinatario,
        status,
        observacoes,
        letterFile,
        proofFile,
      });
      await onChanged();
      setModalOpen(false);
      onToast(editing ? 'Ofício atualizado.' : 'Ofício cadastrado.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar ofício.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={munFilter}
            onChange={(e) => setMunFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
          >
            <option value="todos">Todos os municípios</option>
            {municipalities.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nome}/{m.uf}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'todos' | OfficialLetterStatus)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
          >
            <option value="todos">Todos os status</option>
            {OFFICIAL_LETTER_STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>
        </div>

        {canEdit && (
          <button
            type="button"
            disabled={municipalities.length === 0}
            onClick={openCreate}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Ofício
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">
            Nenhum ofício registrado para os filtros aplicados.
          </p>
        ) : (
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="px-4 py-3">Nº/Ano & Data</th>
                <th className="px-4 py-3">Município / Destinatário</th>
                <th className="px-4 py-3">Assunto & Contrato</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Anexos</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 whitespace-nowrap">
                    <p className="font-semibold text-slate-900">{l.numero_ano}</p>
                    <p className="font-mono text-[11px] text-slate-500">{formatBrDate(l.data_emissao)}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-800">{l.municipality_nome}</p>
                    <p className="text-[11px] text-slate-500">{l.destinatario}</p>
                  </td>
                  <td className="max-w-xs px-4 py-3">
                    <p className="text-slate-800">{l.assunto}</p>
                    {l.contract_numero && (
                      <p className="mt-0.5 text-[11px] text-[#00609e]">Contrato: {l.contract_numero}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-700 whitespace-nowrap">{l.status}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {l.file_name && perms.can_download && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await downloadInstitutionAttachment({
                                institutionId: institution.id,
                                subcollection: 'official_letters',
                                docId: l.id,
                                attachment: l,
                                partSubcollection: 'arquivo_partes',
                              });
                              await recordAuditEvent({
                                actor: portalUser,
                                institution_id: institution.id,
                                event_type: 'FILE_DOWNLOAD',
                                target_project_or_unit: institution.nome_fantasia,
                                target_entity: 'official_letter',
                                target_id: l.id,
                                action_summary: `Download de ofício ${l.numero_ano} (${l.file_name}).`,
                              });
                            } catch {
                              onToast('Falha ao baixar PDF do ofício.');
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-[#00609e] hover:bg-slate-100 cursor-pointer"
                        >
                          <FileText className="h-3 w-3" /> Ofício
                        </button>
                      )}
                      {l.proof_file_name && perms.can_download && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await downloadInstitutionAttachment({
                                institutionId: institution.id,
                                subcollection: 'official_letters',
                                docId: l.id,
                                attachment: {
                                  file_name: l.proof_file_name,
                                  file_type: l.proof_file_type,
                                  storage_path: l.proof_storage_path,
                                  storage_mode: l.proof_storage_mode,
                                },
                                partSubcollection: 'proof_partes',
                              });
                              await recordAuditEvent({
                                actor: portalUser,
                                institution_id: institution.id,
                                event_type: 'FILE_DOWNLOAD',
                                target_project_or_unit: institution.nome_fantasia,
                                target_entity: 'official_letter_proof',
                                target_id: l.id,
                                action_summary: `Download de comprovante/resposta do ofício ${l.numero_ano}.`,
                              });
                            } catch {
                              onToast('Falha ao baixar comprovante.');
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                        >
                          <Download className="h-3 w-3" /> Comprovante
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {canEdit && (
                        <button type="button" onClick={() => openEdit(l)} className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-[#00609e] cursor-pointer">
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {perms.can_delete && (
                        <button type="button" onClick={() => setConfirmDelete(l)} className="rounded border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editing ? 'Editar Ofício' : 'Novo Ofício'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="cursor-pointer p-1">
                <X className="h-4 w-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5 p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Município *</label>
                  <select
                    required
                    value={municipalityId}
                    onChange={(e) => {
                      setMunicipalityId(e.target.value);
                      setContractId('');
                    }}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    {municipalities.map((m) => (
                      <option key={m.id} value={m.id}>{m.nome}/{m.uf}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Contrato vinculado (opcional)</label>
                  <select
                    value={contractId}
                    onChange={(e) => setContractId(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    <option value="">Sem vínculo específico</option>
                    {availableContractsForMun.map((c) => (
                      <option key={c.id} value={c.id}>{c.numero_contrato}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Número / Ano *</label>
                  <input
                    required
                    value={numeroAno}
                    onChange={(e) => setNumeroAno(e.target.value)}
                    placeholder="Ex.: Ofício nº 042/2026"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Data de Emissão / Protocolo *</label>
                  <input
                    required
                    type="date"
                    value={dataEmissao}
                    onChange={(e) => setDataEmissao(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Destinatário *</label>
                  <input
                    required
                    value={destinatario}
                    onChange={(e) => setDestinatario(e.target.value)}
                    placeholder="Ex.: Secretaria Municipal de Saúde"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as OfficialLetterStatus)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    {OFFICIAL_LETTER_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Assunto / Resumo *</label>
                <input
                  required
                  value={assunto}
                  onChange={(e) => setAssunto(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              {perms.can_upload && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">PDF do Ofício</label>
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                      onChange={(e) => setLetterFile(e.target.files?.[0] || null)}
                      className="mt-1 block w-full text-xs text-slate-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Comprovante de Protocolo / Resposta
                    </label>
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                      onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                      className="mt-1 block w-full text-xs text-slate-600"
                    />
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button type="button" onClick={() => setModalOpen(false)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs cursor-pointer">Cancelar</button>
                <button type="submit" disabled={saving} className="h-9 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white cursor-pointer disabled:opacity-60">
                  {saving ? 'Salvando...' : 'Salvar Ofício'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold text-red-800">Excluir ofício?</h3>
            <p className="text-xs text-slate-600">
              Confirma a exclusão do <strong>{confirmDelete.numero_ano}</strong>?
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDelete(null)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs cursor-pointer">Cancelar</button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await deleteOfficialLetter(portalUser, institution, confirmDelete);
                    await onChanged();
                    setConfirmDelete(null);
                    onToast('Ofício excluído.');
                  } finally {
                    setSaving(false);
                  }
                }}
                className="h-9 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white cursor-pointer"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
