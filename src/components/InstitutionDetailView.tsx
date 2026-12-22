import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Briefcase,
  Building2,
  Download,
  Edit3,
  Eye,
  FileCheck2,
  FileText,
  History,
  Mail,
  MapPin,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { recordAuditEvent } from '../services/auditLogs';
import {
  downloadInstitutionAttachment,
  fetchInstitutionAttachmentBlob,
  formatFileSize,
  validateInstitutionFile,
} from '../services/institutionFiles';
import {
  INSTITUTION_DOCUMENT_CATEGORIES,
  PARTNER_DOCUMENT_CATEGORIES,
  InstitutionBundle,
  deleteInstitutionCnd,
  deleteInstitutionDocument,
  evaluateCndSemaphore,
  getTodaySaoPauloIso,
  getUnitInstitutionMatch,
  loadInstitutionBundle,
  renewInstitutionCnd,
  saveInstitutionCnd,
  saveInstitutionDocument,
  updateInstitutionGlobalCndAlertDays,
} from '../services/institutions';
import { getEffectiveInstitutionPermissions } from '../services/rbac';
import {
  DashboardUnitDatabase,
  Institution,
  InstitutionCnd,
  InstitutionCndSemaphore,
  InstitutionDocument,
  InstitutionDocumentCategory,
  PortalUser,
} from '../types/dashboard';
import {
  ContractsTab,
  MunicipalitiesTab,
  OfficialLettersTab,
} from './InstitutionMunicipalityTabs';

type DetailTab = 'documentos' | 'cnds' | 'municipios' | 'contratos' | 'oficios';

interface InstitutionDetailViewProps {
  institution: Institution;
  portalUser: PortalUser;
  units?: DashboardUnitDatabase[];
  onLinkUnitInstitution?: (unitId: string, institution: Institution | null) => Promise<void>;
  onOpenUnit?: (unitId: string) => void;
  onBack: () => void;
  onToast: (msg: string) => void;
  onInstitutionUpdated: (inst: Institution) => void;
}

function formatBrDate(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export const InstitutionDetailView: React.FC<InstitutionDetailViewProps> = ({
  institution,
  portalUser,
  units,
  onLinkUnitInstitution,
  onOpenUnit,
  onBack,
  onToast,
  onInstitutionUpdated,
}) => {
  const isPartner = institution.entity_type === 'parceiro';
  const docCategories = isPartner
    ? PARTNER_DOCUMENT_CATEGORIES
    : INSTITUTION_DOCUMENT_CATEGORIES;
  const defaultDocCategory: InstitutionDocumentCategory = isPartner
    ? 'Contrato Social'
    : 'Estatuto Social';
  const EntityIcon = isPartner ? Briefcase : Building2;
  const accentBg = isPartner ? 'bg-[#0e7490]' : 'bg-[#1d4ed8]';
  const accentHoverBg = isPartner ? 'hover:bg-[#155e75]' : 'hover:bg-[#1e40af]';
  const accentText = isPartner ? 'text-[#0e7490]' : 'text-[#1d4ed8]';
  const headerSurfaceClass = isPartner
    ? 'border-[#0e7490]/25 border-t-4 border-t-[#0e7490] bg-gradient-to-b from-[#ecfeff]/80 to-white'
    : 'border-[#1d4ed8]/25 border-t-4 border-t-[#1d4ed8] bg-gradient-to-b from-[#eff5ff]/90 to-white';

  const [activeTab, setActiveTab] = useState<DetailTab>('documentos');
  const [loading, setLoading] = useState(true);
  const [bundle, setBundle] = useState<InstitutionBundle>({
    documents: [],
    cnds: [],
    municipalities: [],
    contracts: [],
    letters: [],
  });
  const [munJumpFilter, setMunJumpFilter] = useState<string>('todos');

  const perms = useMemo(
    () => getEffectiveInstitutionPermissions(portalUser, institution.id),
    [portalUser, institution.id]
  );

  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  const loadData = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const data = await loadInstitutionBundle(institution.id);
      setBundle(data);
    } catch (err) {
      console.error('Erro ao carregar dados da instituição/parceiro:', err);
      onToastRef.current(
        err instanceof Error && err.message
          ? `Não foi possível carregar os registros: ${err.message}`
          : 'Não foi possível carregar os registros desta instituição.'
      );
    } finally {
      setLoading(false);
    }
  }, [institution.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // --- Summary CNDs (always current versions) ---
  const cndSummary = useMemo(() => {
    const activeCnds = bundle.cnds.filter((c) => c.is_current);
    let verde = 0;
    let amarelo = 0;
    let vermelho = 0;
    activeCnds.forEach((c) => {
      const s = evaluateCndSemaphore(c.data_vencimento, c.dias_para_alerta);
      if (s.level === 'verde') verde += 1;
      else if (s.level === 'amarelo') amarelo += 1;
      else vermelho += 1;
    });
    return { total: activeCnds.length, verde, amarelo, vermelho };
  }, [bundle.cnds]);

  // ============================================================
  // State: Documentos
  // ============================================================
  const [docCategoryFilter, setDocCategoryFilter] = useState<'todos' | InstitutionDocumentCategory>('todos');
  const [docSearch, setDocSearch] = useState('');
  const [docModalOpen, setDocModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<InstitutionDocument | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState<InstitutionDocumentCategory>(defaultDocCategory);
  const [docDate, setDocDate] = useState(getTodaySaoPauloIso());
  const [docVersion, setDocVersion] = useState('1.0');
  const [docDesc, setDocDesc] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docConfirmDel, setDocConfirmDel] = useState<InstitutionDocument | null>(null);
  const [previewDoc, setPreviewDoc] = useState<InstitutionDocument | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState<string>('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const closePreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewMime('');
    setPreviewError(null);
    setPreviewDoc(null);
  };

  const openDocPreview = async (d: InstitutionDocument) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewError(null);
    setPreviewMime(d.file_type || '');
    setPreviewDoc(d);
    setPreviewLoading(true);
    try {
      const res = await fetchInstitutionAttachmentBlob({
        institutionId: institution.id,
        subcollection: 'documents',
        docId: d.id,
        attachment: d,
      });
      const url = URL.createObjectURL(res.blob);
      setPreviewMime(res.mimeType || d.file_type || 'application/octet-stream');
      setPreviewUrl(url);
    } catch (err) {
      console.error('Falha ao visualizar documento:', err);
      setPreviewError(
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível carregar a visualização deste arquivo.'
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  // ============================================================
  // State: CNDs
  // ============================================================
  const [cndSemaphoreFilter, setCndSemaphoreFilter] = useState<'todos' | InstitutionCndSemaphore>('todos');
  const [cndSearch, setCndSearch] = useState('');
  const [showCndHistory, setShowCndHistory] = useState(false);
  const [globalAlertInput, setGlobalAlertInput] = useState(String(institution.cnd_alerta_dias_padrao || 30));
  const [cndModalOpen, setCndModalOpen] = useState(false);
  const [editingCnd, setEditingCnd] = useState<InstitutionCnd | null>(null);
  const [renewingCnd, setRenewingCnd] = useState<InstitutionCnd | null>(null);
  const [cndTipo, setCndTipo] = useState('');
  const [cndOrgao, setCndOrgao] = useState('');
  const [cndNumero, setCndNumero] = useState('');
  const [cndEmissao, setCndEmissao] = useState(getTodaySaoPauloIso());
  const [cndVencimento, setCndVencimento] = useState(getTodaySaoPauloIso());
  const [cndAlertaDias, setCndAlertaDias] = useState(institution.cnd_alerta_dias_padrao || 30);
  const [cndObs, setCndObs] = useState('');
  const [cndFile, setCndFile] = useState<File | null>(null);
  const [cndConfirmDel, setCndConfirmDel] = useState<InstitutionCnd | null>(null);

  const [saving, setSaving] = useState(false);

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    return bundle.documents.filter((d) => {
      if (docCategoryFilter !== 'todos' && d.categoria !== docCategoryFilter) return false;
      if (!q) return true;
      return (
        d.titulo.toLowerCase().includes(q) ||
        d.categoria.toLowerCase().includes(q) ||
        (d.descricao || '').toLowerCase().includes(q)
      );
    });
  }, [bundle.documents, docCategoryFilter, docSearch]);

  const filteredCnds = useMemo(() => {
    const q = cndSearch.trim().toLowerCase();
    return bundle.cnds
      .filter((c) => (showCndHistory ? true : c.is_current))
      .map((c) => ({ cnd: c, sem: evaluateCndSemaphore(c.data_vencimento, c.dias_para_alerta) }))
      .filter(({ cnd, sem }) => {
        if (cndSemaphoreFilter !== 'todos' && sem.level !== cndSemaphoreFilter) return false;
        if (!q) return true;
        return (
          cnd.tipo_nome.toLowerCase().includes(q) ||
          cnd.orgao_emissor.toLowerCase().includes(q) ||
          cnd.numero_controle.toLowerCase().includes(q)
        );
      });
  }, [bundle.cnds, cndSearch, cndSemaphoreFilter, showCndHistory]);

  const handleSaveDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (docFile) {
      const err = validateInstitutionFile(docFile);
      if (err) { onToast(err); return; }
    }
    setSaving(true);
    try {
      const savedDoc = await saveInstitutionDocument(portalUser, institution, {
        id: editingDoc?.id,
        titulo: docTitle,
        categoria: docCategory,
        data_documento: docDate,
        versao: docVersion,
        descricao: docDesc,
        file: docFile,
        existingDoc: editingDoc,
      });
      setBundle((prev) => {
        const others = prev.documents.filter((d) => d.id !== savedDoc.id);
        const nextDocs = [savedDoc, ...others].sort(
          (a, b) =>
            (b.data_documento || '').localeCompare(a.data_documento || '') ||
            (b.created_at || '').localeCompare(a.created_at || '')
        );
        return { ...prev, documents: nextDocs };
      });
      if (docCategoryFilter !== 'todos' && docCategoryFilter !== savedDoc.categoria) {
        setDocCategoryFilter('todos');
      }
      if (docSearch.trim()) {
        const q = docSearch.trim().toLowerCase();
        const matches =
          savedDoc.titulo.toLowerCase().includes(q) ||
          savedDoc.categoria.toLowerCase().includes(q) ||
          (savedDoc.descricao || '').toLowerCase().includes(q);
        if (!matches) setDocSearch('');
      }
      setDocModalOpen(false);
      onToast(editingDoc ? 'Documento atualizado.' : 'Documento adicionado com sucesso.');
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar documento.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCnd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cndFile) {
      const err = validateInstitutionFile(cndFile);
      if (err) { onToast(err); return; }
    }
    setSaving(true);
    try {
      if (renewingCnd) {
        await renewInstitutionCnd(portalUser, institution, renewingCnd, {
          numero_controle: cndNumero,
          data_emissao: cndEmissao,
          data_vencimento: cndVencimento,
          dias_para_alerta: cndAlertaDias,
          observacoes: cndObs,
          file: cndFile,
        });
        onToast(`CND renovada (versão ${renewingCnd.versao + 1}). Versão anterior mantida no histórico.`);
      } else {
        await saveInstitutionCnd(portalUser, institution, {
          id: editingCnd?.id,
          tipo_nome: cndTipo,
          orgao_emissor: cndOrgao,
          numero_controle: cndNumero,
          data_emissao: cndEmissao,
          data_vencimento: cndVencimento,
          dias_para_alerta: cndAlertaDias,
          observacoes: cndObs,
          file: cndFile,
        });
        onToast(editingCnd ? 'CND atualizada.' : 'CND cadastrada com semáforo automático.');
      }
      await loadData();
      setCndModalOpen(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar CND.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGlobalAlert = async () => {
    const days = Math.max(1, Math.min(365, Math.round(Number(globalAlertInput) || 30)));
    setSaving(true);
    try {
      const updated = await updateInstitutionGlobalCndAlertDays(portalUser, institution, days);
      onInstitutionUpdated(updated);
      setGlobalAlertInput(String(days));
      onToast(`Alerta global padrão atualizado para ${days} dia(s).`);
    } catch {
      onToast('Não foi possível atualizar o alerta global.');
    } finally {
      setSaving(false);
    }
  };

  const managedUnitsCount = useMemo(() => {
    if (!units) return 0;
    if (isPartner) {
      return units.filter((u) => (institution.linked_unit_ids || []).includes(u.id)).length;
    }
    return units.filter((u) => getUnitInstitutionMatch(u, institution) !== null).length;
  }, [institution, isPartner, units]);

  const tabs: { id: DetailTab; label: string; count: number; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'documentos', label: 'Documentos', count: bundle.documents.length, icon: FileText },
    { id: 'cnds', label: 'CNDs e Certidões', count: cndSummary.total, icon: FileCheck2 },
    {
      id: 'municipios',
      label: 'Municípios e Unidades',
      count: bundle.municipalities.length + managedUnitsCount,
      icon: MapPin,
    },
    { id: 'contratos', label: 'Contratos', count: bundle.contracts.length, icon: ScrollText },
    {
      id: 'oficios',
      label: 'Ofícios e Propostas',
      count: bundle.letters.length,
      icon: Mail,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Institution Header */}
      <div className={`rounded-xl border p-5 shadow-xs ${headerSurfaceClass}`}>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={onBack}
              className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              title={isPartner ? 'Voltar para Clientes e Parceiros' : 'Voltar para lista de instituições'}
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <p className={`text-[11px] font-semibold uppercase tracking-wider ${accentText}`}>
                {isPartner ? 'Cliente / Parceiro' : 'Instituição Gestora'}
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                <EntityIcon className={`h-4 w-4 ${accentText}`} />
                <h1 className="font-display text-xl font-bold text-slate-900">
                  {institution.nome_fantasia}
                </h1>
                {isPartner && institution.segmento && (
                  <span className="text-xs font-medium text-[#0e7490]">
                    · {institution.segmento}
                  </span>
                )}
                <span
                  className={`text-[11px] font-semibold ${
                    institution.status === 'ativo' ? 'text-emerald-700' : 'text-slate-400'
                  }`}
                >
                  · {institution.status === 'ativo' ? (isPartner ? 'Ativo' : 'Ativa') : (isPartner ? 'Inativo' : 'Inativa')}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500 tabular-nums">
                {institution.razao_social} · CNPJ{' '}
                <span className="font-mono text-slate-700">{institution.cnpj}</span> ·{' '}
                {institution.municipio_sede ? `${institution.municipio_sede}/${institution.uf}` : institution.uf}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadData()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar dados
          </button>
        </div>

        {/* CND Top Summary Cards */}
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4 tabular-nums">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <p className="text-[11px] font-medium text-slate-500">Total de CNDs</p>
            <p className="mt-0.5 font-display text-xl font-bold text-slate-900">{cndSummary.total}</p>
          </div>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5">
            <p className="text-[11px] font-medium text-emerald-800">Válidas (Verde)</p>
            <p className="mt-0.5 font-display text-xl font-bold text-emerald-700">{cndSummary.verde}</p>
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3.5 py-2.5">
            <p className="text-[11px] font-medium text-amber-800">A Vencer (Amarelo)</p>
            <p className="mt-0.5 font-display text-xl font-bold text-amber-700">{cndSummary.amarelo}</p>
          </div>
          <div className="rounded-lg border border-red-200 bg-red-50/60 px-3.5 py-2.5">
            <p className="text-[11px] font-medium text-red-800">Vencidas (Vermelho)</p>
            <p className="mt-0.5 font-display text-xl font-bold text-red-700">{cndSummary.vermelho}</p>
          </div>
        </div>

        {/* Internal Tabs */}
        <div className="mt-4 flex flex-wrap gap-1 border-t border-slate-100 pt-3">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? `${accentBg} text-white`
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
                <span className={`tabular-nums text-[11px] ${active ? 'text-white/80' : 'text-slate-400'}`}>
                  ({t.count})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-xs text-slate-500">
          Carregando informações isoladas da instituição...
        </div>
      ) : activeTab === 'documentos' ? (
        /* =================== TAB DOCUMENTOS =================== */
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                  placeholder="Buscar documento..."
                  className="h-9 w-full rounded-lg border border-slate-300 pr-3 pl-8 text-xs"
                />
              </div>
              <select
                value={docCategoryFilter}
                onChange={(e) => setDocCategoryFilter(e.target.value as 'todos' | InstitutionDocumentCategory)}
                className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="todos">Todas as categorias</option>
                {docCategories.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>
            {(perms.can_manage_documents || perms.can_upload) && (
              <button
                type="button"
                onClick={() => {
                  setEditingDoc(null);
                  setDocTitle('');
                  setDocCategory(defaultDocCategory);
                  setDocDate(getTodaySaoPauloIso());
                  setDocVersion('1.0');
                  setDocDesc('');
                  setDocFile(null);
                  setDocModalOpen(true);
                }}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg ${accentBg} px-3.5 text-xs font-semibold text-white ${accentHoverBg} cursor-pointer`}
              >
                <Plus className="h-3.5 w-3.5" />
                Novo Documento
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            {filteredDocs.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                Nenhum documento institucional cadastrado nesta categoria.
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="px-4 py-3">Título & Descrição</th>
                    <th className="px-4 py-3">Categoria</th>
                    <th className="px-4 py-3">Data / Versão</th>
                    <th className="px-4 py-3">Arquivo</th>
                    <th className="px-4 py-3">Enviado por</th>
                    <th className="px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDocs.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{d.titulo}</p>
                        {d.descricao && <p className="mt-0.5 text-[11px] text-slate-500">{d.descricao}</p>}
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{d.categoria}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                        {formatBrDate(d.data_documento)} · v{d.versao}
                      </td>
                      <td className="px-4 py-3 text-[11px] text-slate-600">
                        {d.file_name ? (
                          <span>
                            {d.file_name} <span className="text-slate-400">({formatFileSize(d.file_size)})</span>
                          </span>
                        ) : '—'}
                      </td>
                      <td className="px-4 py-3 text-[11px] text-slate-500">{d.uploaded_by_nome}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {d.file_name && perms.can_download && (
                            <>
                              <button
                                type="button"
                                onClick={() => void openDocPreview(d)}
                                className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-[#00609e] cursor-pointer"
                                title="Visualizar arquivo"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await downloadInstitutionAttachment({
                                      institutionId: institution.id,
                                      subcollection: 'documents',
                                      docId: d.id,
                                      attachment: d,
                                    });
                                    await recordAuditEvent({
                                      actor: portalUser,
                                      institution_id: institution.id,
                                      event_type: 'FILE_DOWNLOAD',
                                      target_project_or_unit: institution.nome_fantasia,
                                      target_entity: 'institution_document',
                                      target_id: d.id,
                                      action_summary: `Download de documento ${d.titulo} (${d.file_name}).`,
                                    });
                                  } catch {
                                    onToast('Falha ao baixar arquivo.');
                                  }
                                }}
                                className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-[#00609e] cursor-pointer"
                                title="Baixar arquivo"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          {(perms.can_manage_documents || perms.can_upload) && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDoc(d);
                                setDocTitle(d.titulo);
                                setDocCategory(d.categoria);
                                setDocDate(d.data_documento);
                                setDocVersion(d.versao);
                                setDocDesc(d.descricao || '');
                                setDocFile(null);
                                setDocModalOpen(true);
                              }}
                              className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-[#00609e] cursor-pointer"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {perms.can_delete && (
                            <button
                              type="button"
                              onClick={() => setDocConfirmDel(d)}
                              className="rounded border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                            >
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
        </div>
      ) : activeTab === 'cnds' ? (
        /* =================== TAB CNDs =================== */
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px]">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    value={cndSearch}
                    onChange={(e) => setCndSearch(e.target.value)}
                    placeholder="Buscar certidão, órgão ou código..."
                    className="h-9 w-full rounded-lg border border-slate-300 pr-3 pl-8 text-xs"
                  />
                </div>
                <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
                  {([
                    { id: 'todos', label: 'Todas' },
                    { id: 'verde', label: 'Válidas' },
                    { id: 'amarelo', label: 'A Vencer' },
                    { id: 'vermelho', label: 'Vencidas' },
                  ] as const).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setCndSemaphoreFilter(f.id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                        cndSemaphoreFilter === f.id
                          ? 'bg-[#00609e] text-white'
                          : 'text-slate-600 hover:bg-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer ml-1">
                  <input
                    type="checkbox"
                    checked={showCndHistory}
                    onChange={(e) => setShowCndHistory(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Mostrar histórico renovado
                </label>
              </div>

              {(perms.can_manage_cnds || perms.can_upload) && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCnd(null);
                    setRenewingCnd(null);
                    setCndTipo('');
                    setCndOrgao('');
                    setCndNumero('');
                    setCndEmissao(getTodaySaoPauloIso());
                    setCndVencimento(getTodaySaoPauloIso());
                    setCndAlertaDias(institution.cnd_alerta_dias_padrao || 30);
                    setCndObs('');
                    setCndFile(null);
                    setCndModalOpen(true);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Nova CND
                </button>
              )}
            </div>

            {perms.can_manage_cnds && (
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
                <span>Alerta padrão global desta instituição (America/Sao_Paulo):</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={globalAlertInput}
                  onChange={(e) => setGlobalAlertInput(e.target.value)}
                  className="h-8 w-20 rounded-lg border border-slate-300 px-2 text-xs tabular-nums"
                />
                <span>dias antes do vencimento</span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveGlobalAlert()}
                  className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-[#00609e] hover:bg-slate-100 cursor-pointer"
                >
                  Atualizar padrão
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            {filteredCnds.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                Nenhuma certidão encontrada para os filtros aplicados.
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="px-4 py-3">Semáforo</th>
                    <th className="px-4 py-3">Certidão / Órgão Emissor</th>
                    <th className="px-4 py-3">Controle</th>
                    <th className="px-4 py-3">Emissão / Vencimento</th>
                    <th className="px-4 py-3">Versão</th>
                    <th className="px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCnds.map(({ cnd, sem }) => {
                    const dotClass =
                      sem.level === 'verde'
                        ? 'bg-emerald-500'
                        : sem.level === 'amarelo'
                        ? 'bg-amber-500'
                        : 'bg-red-500';
                    const textClass =
                      sem.level === 'verde'
                        ? 'text-emerald-700'
                        : sem.level === 'amarelo'
                        ? 'text-amber-700'
                        : 'text-red-700';
                    return (
                      <tr key={cnd.id} className={cnd.is_current ? 'hover:bg-slate-50/70' : 'bg-slate-50/60 opacity-75'}>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1.5 font-semibold ${textClass}`}>
                            <span className={`h-2.5 w-2.5 rounded-full ${dotClass}`} />
                            {cnd.is_current ? sem.label : 'Histórico'}
                          </span>
                          <p className="mt-0.5 text-[10px] text-slate-500">
                            {cnd.is_current ? sem.hint : 'Substituída por renovação'}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{cnd.tipo_nome}</p>
                          <p className="text-[11px] text-slate-500">{cnd.orgao_emissor}</p>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-700">
                          {cnd.numero_controle || '—'}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                          <p>Emiss.: {formatBrDate(cnd.data_emissao)}</p>
                          <p className="font-semibold">Venc.: {formatBrDate(cnd.data_vencimento)}</p>
                        </td>
                        <td className="px-4 py-3 text-[11px] text-slate-600 whitespace-nowrap">
                          v{cnd.versao} · Alerta {cnd.dias_para_alerta}d
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {cnd.file_name && perms.can_download && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await downloadInstitutionAttachment({
                                      institutionId: institution.id,
                                      subcollection: 'cnds',
                                      docId: cnd.id,
                                      attachment: cnd,
                                    });
                                    await recordAuditEvent({
                                      actor: portalUser,
                                      institution_id: institution.id,
                                      event_type: 'FILE_DOWNLOAD',
                                      target_project_or_unit: institution.nome_fantasia,
                                      target_entity: 'institution_cnd',
                                      target_id: cnd.id,
                                      action_summary: `Download da CND ${cnd.tipo_nome} (${cnd.file_name}).`,
                                    });
                                  } catch {
                                    onToast('Falha ao baixar certidão.');
                                  }
                                }}
                                className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-[#00609e] cursor-pointer"
                                title={`Baixar ${cnd.file_name}`}
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {cnd.is_current && perms.can_manage_cnds && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCnd(null);
                                  setRenewingCnd(cnd);
                                  setCndTipo(cnd.tipo_nome);
                                  setCndOrgao(cnd.orgao_emissor);
                                  setCndNumero('');
                                  setCndEmissao(getTodaySaoPauloIso());
                                  setCndVencimento('');
                                  setCndAlertaDias(cnd.dias_para_alerta);
                                  setCndObs('');
                                  setCndFile(null);
                                  setCndModalOpen(true);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-[#00609e]/30 bg-[#00609e]/5 px-2 py-1 text-[11px] font-semibold text-[#00609e] hover:bg-[#00609e]/10 cursor-pointer"
                                title="Renovar mantendo versão anterior no histórico"
                              >
                                <History className="h-3 w-3" />
                                Renovar
                              </button>
                            )}
                            {(perms.can_manage_cnds || perms.can_upload) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRenewingCnd(null);
                                  setEditingCnd(cnd);
                                  setCndTipo(cnd.tipo_nome);
                                  setCndOrgao(cnd.orgao_emissor);
                                  setCndNumero(cnd.numero_controle);
                                  setCndEmissao(cnd.data_emissao);
                                  setCndVencimento(cnd.data_vencimento);
                                  setCndAlertaDias(cnd.dias_para_alerta);
                                  setCndObs(cnd.observacoes || '');
                                  setCndFile(null);
                                  setCndModalOpen(true);
                                }}
                                className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-[#00609e] cursor-pointer"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {perms.can_delete && (
                              <button
                                type="button"
                                onClick={() => setCndConfirmDel(cnd)}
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
        </div>
      ) : activeTab === 'municipios' ? (
        <MunicipalitiesTab
          institution={institution}
          portalUser={portalUser}
          perms={perms}
          units={units}
          onLinkUnitInstitution={onLinkUnitInstitution}
          onInstitutionUpdated={onInstitutionUpdated}
          onOpenUnit={onOpenUnit}
          municipalities={bundle.municipalities}
          contracts={bundle.contracts}
          letters={bundle.letters}
          onChanged={loadData}
          onJumpToContracts={(munId) => {
            setMunJumpFilter(munId);
            setActiveTab('contratos');
          }}
          onJumpToLetters={(munId) => {
            setMunJumpFilter(munId);
            setActiveTab('oficios');
          }}
          onToast={onToast}
        />
      ) : activeTab === 'contratos' ? (
        <ContractsTab
          key={`ctr-${munJumpFilter}`}
          institution={institution}
          portalUser={portalUser}
          perms={perms}
          units={units}
          municipalities={bundle.municipalities}
          contracts={bundle.contracts}
          initialMunicipalityFilter={munJumpFilter}
          onChanged={loadData}
          onToast={onToast}
        />
      ) : (
        <OfficialLettersTab
          key={`ofi-${munJumpFilter}`}
          institution={institution}
          portalUser={portalUser}
          perms={perms}
          units={units}
          municipalities={bundle.municipalities}
          contracts={bundle.contracts}
          letters={bundle.letters}
          initialMunicipalityFilter={munJumpFilter}
          onChanged={loadData}
          onToast={onToast}
        />
      )}

      {/* Modal Documentos */}
      {docModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editingDoc
                  ? 'Editar Documento'
                  : isPartner
                  ? 'Novo Documento Empresarial'
                  : 'Novo Documento Institucional'}
              </h3>
              <button type="button" onClick={() => setDocModalOpen(false)} className="cursor-pointer p-1">
                <X className="h-4 w-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveDoc(e)} className="space-y-3.5 p-5">
              <div>
                <label className="block text-xs font-medium text-slate-700">Título *</label>
                <input required value={docTitle} onChange={(e) => setDocTitle(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Categoria *</label>
                  <select value={docCategory} onChange={(e) => setDocCategory(e.target.value as InstitutionDocumentCategory)} className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs">
                    {docCategories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Data *</label>
                  <input required type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Versão</label>
                  <input value={docVersion} onChange={(e) => setDocVersion(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Descrição / Observações</label>
                <textarea rows={2} value={docDesc} onChange={(e) => setDocDesc(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs" />
              </div>
              {perms.can_upload && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">Arquivo (PDF, DOCX, JPG, PNG — até 10 MB)</label>
                  <input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" onChange={(e) => setDocFile(e.target.files?.[0] || null)} className="mt-1 block w-full text-xs text-slate-600" />
                </div>
              )}
              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button type="button" onClick={() => setDocModalOpen(false)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs cursor-pointer">Cancelar</button>
                <button type="submit" disabled={saving} className="h-9 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white cursor-pointer disabled:opacity-60">
                  {saving ? 'Salvando...' : 'Salvar Documento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal CNDs (Novo / Editar / Renovar) */}
      {cndModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                {renewingCnd ? `Renovar CND (${renewingCnd.tipo_nome})` : editingCnd ? 'Editar CND' : 'Nova CND / Certidão'}
              </h3>
              <button type="button" onClick={() => setCndModalOpen(false)} className="cursor-pointer p-1">
                <X className="h-4 w-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveCnd(e)} className="space-y-3.5 p-5">
              {renewingCnd && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                  A certidão anterior (v{renewingCnd.versao}, venc. {formatBrDate(renewingCnd.data_vencimento)}) será mantida no histórico de renovações.
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Tipo / Nome da Certidão *</label>
                  <input
                    required
                    disabled={Boolean(renewingCnd)}
                    value={cndTipo}
                    onChange={(e) => setCndTipo(e.target.value)}
                    placeholder="Ex.: CND Federal / RFB"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Órgão Emissor *</label>
                  <input
                    required
                    disabled={Boolean(renewingCnd)}
                    value={cndOrgao}
                    onChange={(e) => setCndOrgao(e.target.value)}
                    placeholder="Ex.: Receita Federal do Brasil"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Número / Código de Controle</label>
                  <input value={cndNumero} onChange={(e) => setCndNumero(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Dias para Alerta (Amarelo)</label>
                  <input type="number" min={0} max={365} value={cndAlertaDias} onChange={(e) => setCndAlertaDias(Number(e.target.value) || 30)} className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs tabular-nums" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Data de Emissão *</label>
                  <input required type="date" value={cndEmissao} onChange={(e) => setCndEmissao(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Data de Vencimento *</label>
                  <input required type="date" value={cndVencimento} onChange={(e) => setCndVencimento(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Observações</label>
                <textarea rows={2} value={cndObs} onChange={(e) => setCndObs(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs" />
              </div>
              {perms.can_upload && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">Anexo PDF da Certidão</label>
                  <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setCndFile(e.target.files?.[0] || null)} className="mt-1 block w-full text-xs text-slate-600" />
                </div>
              )}
              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button type="button" onClick={() => setCndModalOpen(false)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs cursor-pointer">Cancelar</button>
                <button type="submit" disabled={saving} className="h-9 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white cursor-pointer disabled:opacity-60">
                  {saving ? 'Salvando...' : renewingCnd ? 'Confirmar Renovação' : 'Salvar CND'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmação Excluir Documento */}
      {docConfirmDel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold text-red-800">Excluir documento?</h3>
            <p className="text-xs text-slate-600">Confirma a exclusão de <strong>{docConfirmDel.titulo}</strong>?</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDocConfirmDel(null)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs cursor-pointer">Cancelar</button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await deleteInstitutionDocument(portalUser, institution, docConfirmDel);
                    await loadData();
                    setDocConfirmDel(null);
                    onToast('Documento excluído.');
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

      {/* Confirmação Excluir CND */}
      {cndConfirmDel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold text-red-800">Excluir certidão?</h3>
            <p className="text-xs text-slate-600">Confirma a exclusão de <strong>{cndConfirmDel.tipo_nome}</strong> (v{cndConfirmDel.versao})?</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCndConfirmDel(null)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs cursor-pointer">Cancelar</button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await deleteInstitutionCnd(portalUser, institution, cndConfirmDel);
                    await loadData();
                    setCndConfirmDel(null);
                    onToast('CND excluída.');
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
      {/* Modal de Visualização de Documento */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="min-w-0 pr-4">
                <h3 className="truncate font-display text-sm font-bold text-slate-900">
                  {previewDoc.titulo}
                </h3>
                <p className="truncate text-[11px] text-slate-500">
                  {previewDoc.file_name} · {formatFileSize(previewDoc.file_size)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await downloadInstitutionAttachment({
                        institutionId: institution.id,
                        subcollection: 'documents',
                        docId: previewDoc.id,
                        attachment: previewDoc,
                      });
                    } catch {
                      onToast('Falha ao baixar arquivo.');
                    }
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar
                </button>
                <button
                  type="button"
                  onClick={closePreview}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                  title="Fechar"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4">
              {previewLoading ? (
                <div className="flex h-full items-center justify-center text-xs text-slate-500">
                  Carregando visualização do documento...
                </div>
              ) : previewError ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
                  <p className="max-w-md text-xs text-red-700">{previewError}</p>
                </div>
              ) : previewUrl && (previewMime.includes('pdf') || (previewDoc.file_name || '').toLowerCase().endsWith('.pdf')) ? (
                <iframe
                  src={previewUrl}
                  title={previewDoc.titulo}
                  className="h-full w-full rounded-lg border border-slate-200 bg-white"
                />
              ) : previewUrl && previewMime.startsWith('image/') ? (
                <div className="flex h-full items-center justify-center">
                  <img
                    src={previewUrl}
                    alt={previewDoc.titulo}
                    className="max-h-full max-w-full rounded-lg border border-slate-200 bg-white object-contain shadow-sm"
                  />
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-xs text-slate-600">
                  <p>Pré-visualização direta disponível apenas para PDF e imagens (JPG/PNG).</p>
                  <p className="text-slate-500">Use o botão <strong>Baixar</strong> acima para abrir este arquivo no seu computador.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
