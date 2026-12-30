import React, { useState } from 'react';
import {
  BarChart3,
  Cloud,
  CloudUpload,
  Database,
  Download,
  Eraser,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { FIREBASE_PROJECT_ID } from '../../firebase';
import {
  AlertaEncaminhamento,
  AnalisesGestao,
  AuditEventType,
  ChartType,
  DashboardDatabase,
  DashboardUnitDatabase,
  IndicadorMeta,
  OuvidoriaRegistro,
  PrioridadeAlerta,
  ProducaoEspecialidade,
  ProducaoMedica,
  PublicTopicId,
  StatusDeliberacao,
} from '../../types/dashboard';
import { resetDatabaseToSeed } from '../../services/storage';
import {
  deriveTemporalFields,
  escapeCSVField,
  generateId,
  parseCSV,
} from '../../utils/temporal';

const CHART_OPTIONS: { value: ChartType; label: string }[] = [
  { value: 'bar_vertical', label: 'Barras Verticais' },
  { value: 'bar_horizontal', label: 'Barras Horizontais' },
  { value: 'line_target', label: 'Linha de Tendência + Meta' },
  { value: 'area', label: 'Área Contínua' },
  { value: 'pie_donut', label: 'Pizza / Rosca' },
  { value: 'kpi_progress', label: 'Cartões KPI + Barra de Progresso' },
  { value: 'table', label: 'Tabela Estruturada' },
];

const MODULE_LABELS: Record<
  Exclude<
    PublicTopicId,
    'alertas_encaminhamentos' | 'contratos' | 'oficios_protocolos' | 'relatorio_atividades'
  >,
  string
> = {
  resumo_executivo: 'Resumo Executivo',
  visao_mensal: 'Visão Geral e Mensal',
  producao_assistencial: 'Produção Assistencial',
  servicos_agenda: 'Serviços Especializados e Agenda',
  producao_medica: 'Produção Médica',
  ouvidoria: 'Ouvidoria e Satisfação',
  educacao_permanente: 'Educação Permanente',
};

interface AdminGraficosAnalisesTabProps {
  db: DashboardUnitDatabase;
  onUpdateDb: (nextDb: DashboardDatabase, toastMsg?: string) => void;
}

export const AdminGraficosAnalisesTab: React.FC<AdminGraficosAnalisesTabProps> = ({
  db,
  onUpdateDb,
}) => {
  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[#0F4C5C]" />
          <h3 className="font-display text-base font-semibold text-slate-900">
            Tipo de Gráfico por Módulo e Parâmetro Contratual de Ouvidoria
          </h3>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          {(
            Object.keys(MODULE_LABELS) as Exclude<
              PublicTopicId,
              'alertas_encaminhamentos' | 'contratos' | 'oficios_protocolos' | 'relatorio_atividades'
            >[]
          ).map((modKey) => (
            <div
              key={modKey}
              className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50/50 p-3.5"
            >
              <span className="text-xs font-semibold text-slate-800">
                {MODULE_LABELS[modKey]}
              </span>
              <select
                value={db.chart_preferences[modKey]}
                onChange={(e) =>
                  onUpdateDb(
                    {
                      ...db,
                      chart_preferences: {
                        ...db.chart_preferences,
                        [modKey]: e.target.value as ChartType,
                      },
                    },
                    `Visualização de "${MODULE_LABELS[modKey]}" atualizada.`
                  )
                }
                className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
              >
                {CHART_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
            <span className="text-xs font-semibold text-slate-800">
              Meta Contratual de Satisfação (Ouvidoria)
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min="1"
                max="100"
                value={db.meta_ouvidoria_pct}
                onChange={(e) =>
                  onUpdateDb({
                    ...db,
                    meta_ouvidoria_pct: Number(e.target.value) || 80,
                  })
                }
                className="h-9 w-20 rounded-lg border border-slate-300 bg-white px-2.5 text-right font-mono text-xs text-slate-900"
              />
              <span className="text-xs text-slate-500">%</span>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <h3 className="font-display text-base font-semibold text-slate-900">
          Textos de Leitura de Gestão por Tópico
        </h3>
        {(Object.keys(db.analises_gestao) as (keyof AnalisesGestao)[]).map((topicKey) => (
          <div key={topicKey}>
            <label className="block text-xs font-semibold text-slate-700">
              {topicKey === 'alertas_encaminhamentos'
                ? 'Alertas Críticos e Encaminhamentos'
                : MODULE_LABELS[topicKey]}
            </label>
            <textarea
              rows={2}
              value={db.analises_gestao[topicKey]}
              onChange={(e) =>
                onUpdateDb({
                  ...db,
                  analises_gestao: {
                    ...db.analises_gestao,
                    [topicKey]: e.target.value,
                  },
                })
              }
              className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-800"
            />
          </div>
        ))}
      </div>
    </div>
  );
};

interface AdminDadosSegurancaTabProps {
  db: DashboardUnitDatabase;
  isMaster: boolean;
  canGoals: boolean;
  canContracts: boolean;
  canDownload: boolean;
  canUpload: boolean;
  canDelete: boolean;
  userEmail?: string | null;
  cloudInitialized: boolean;
  isSyncingCloud: boolean;
  onUpdateDb: (nextDb: DashboardDatabase, toastMsg?: string) => void;
  onPublishCurrentToCloud: () => Promise<void>;
  onReloadFromCloud: () => Promise<void>;
  onOpenConfirmZero: () => void;
  onAuditAction?: (
    eventType: AuditEventType,
    targetEntity: string,
    targetId: string,
    actionSummary: string,
    metadata?: Record<string, string | number | boolean | null>
  ) => void;
}

export const AdminDadosSegurancaTab: React.FC<AdminDadosSegurancaTabProps> = ({
  db,
  isMaster,
  canGoals,
  canContracts,
  canDownload,
  canUpload,
  canDelete,
  userEmail,
  cloudInitialized,
  isSyncingCloud,
  onUpdateDb,
  onPublishCurrentToCloud,
  onReloadFromCloud,
  onOpenConfirmZero,
  onAuditAction,
}) => {
  const [csvTarget, setCsvTarget] = useState<
    | 'indicadores_meta'
    | 'producao_especialidades'
    | 'producao_medica'
    | 'ouvidoria'
    | 'alertas_encaminhamentos'
  >('indicadores_meta');
  const [confirmReset, setConfirmReset] = useState(false);

  const triggerDownload = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportJSON = () => {
    if (!canDownload) return;
    const filename = `hemera-base-${db.id}-${new Date().toISOString().slice(0, 10)}.json`;
    triggerDownload(
      JSON.stringify(db, null, 2),
      filename,
      'application/json;charset=utf-8'
    );
    onAuditAction?.(
      'FILE_DOWNLOAD',
      'backup_json',
      db.id,
      `Exportação de backup JSON completo da unidade ${db.unidade.nome}.`,
      { filename }
    );
  };

  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canUpload || (!isMaster && (!canGoals || !canContracts))) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as DashboardDatabase;
        if (!Array.isArray(parsed.indicadores_meta) || !Array.isArray(parsed.sazonalidades)) {
          throw new Error('Estrutura JSON inválida.');
        }
        onUpdateDb({ ...parsed, id: db.id }, 'Base JSON importada e aplicada com sucesso.');
        onAuditAction?.(
          'FILE_UPLOAD',
          'backup_json',
          db.id,
          `Importação de backup JSON (${file.name}) na unidade ${db.unidade.nome}.`
        );
      } catch {
        onUpdateDb(db, 'Erro ao ler JSON: arquivo inválido.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExportCSV = () => {
    if (!canDownload) return;
    const rows = db[csvTarget];
    if (!rows || rows.length === 0) {
      onUpdateDb(db, 'A tabela selecionada não possui registros para exportar.');
      return;
    }
    const headers = Object.keys(rows[0]);
    const csvLines = [
      headers.join(';'),
      ...rows.map((row) =>
        headers
          .map((h) => {
            const val = (row as unknown as Record<string, unknown>)[h];
            return escapeCSVField(Array.isArray(val) ? val.join(' | ') : val);
          })
          .join(';')
      ),
    ];
    triggerDownload(
      '\uFEFF' + csvLines.join('\n'),
      `${csvTarget}-${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv;charset=utf-8'
    );
    onAuditAction?.(
      'FILE_DOWNLOAD',
      `csv_${csvTarget}`,
      db.id,
      `Exportação CSV da tabela ${csvTarget} (${rows.length} linhas) da unidade ${db.unidade.nome}.`
    );
  };

  const handleImportCSV = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canUpload || !canGoals) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCSV(String(reader.result));
      if (parsed.length === 0) {
        onUpdateDb(db, 'Arquivo CSV vazio ou sem cabeçalho válido.');
        return;
      }
      if (csvTarget === 'indicadores_meta') {
        const imported: IndicadorMeta[] = parsed.map((r) => ({
          id: r.id || generateId('ind'),
          data_referencia: deriveTemporalFields(r.data_referencia || '2026-10-31').data_referencia,
          modulo: (['resumo', 'mensal', 'educacao'].includes(r.modulo)
            ? r.modulo
            : 'resumo') as IndicadorMeta['modulo'],
          nome: r.nome || 'Indicador Importado',
          categoria: r.categoria || 'Geral',
          valor_realizado: Number(r.valor_realizado) || 0,
          meta: Number(r.meta) || 0,
          unidade: r.unidade || 'atendimentos',
          observacao: r.observacao || undefined,
        }));
        onUpdateDb(
          { ...db, indicadores_meta: [...imported, ...db.indicadores_meta] },
          `${imported.length} indicador(es) importado(s) via CSV.`
        );
      } else if (csvTarget === 'producao_especialidades') {
        const imported: ProducaoEspecialidade[] = parsed.map((r) => ({
          id: r.id || generateId('pe'),
          data_referencia: deriveTemporalFields(r.data_referencia || '2026-10-31').data_referencia,
          tipo: (['assistencial', 'especialidade', 'diagnostico'].includes(r.tipo)
            ? r.tipo
            : 'especialidade') as ProducaoEspecialidade['tipo'],
          servico: r.servico || 'Serviço Importado',
          realizados: Number(r.realizados || r.volume_total) || 0,
          meta: Number(r.meta || r.meta_mensal) || 0,
          vagas_ofertadas: Number(r.vagas_ofertadas) || 0,
          agendados: Number(r.agendados) || 0,
          observacao: r.observacao || undefined,
        }));
        onUpdateDb(
          { ...db, producao_especialidades: [...imported, ...db.producao_especialidades] },
          `${imported.length} registro(s) importado(s) via CSV.`
        );
      } else if (csvTarget === 'producao_medica') {
        const imported: ProducaoMedica[] = parsed.map((r) => ({
          id: r.id || generateId('pm'),
          data_referencia: deriveTemporalFields(r.data_referencia || '2026-10-31').data_referencia,
          especialidade: r.especialidade || 'Clínica Médica',
          nome_profissional: r.nome_profissional || 'Profissional',
          quantidade_realizada: Number(r.quantidade_realizada) || 0,
          meta_referencia: Number(r.meta_referencia) || 0,
          detalhamento: r.detalhamento || 'Importado via CSV',
        }));
        onUpdateDb(
          { ...db, producao_medica: [...imported, ...db.producao_medica] },
          `${imported.length} registro(s) médicos importado(s) via CSV.`
        );
      } else if (csvTarget === 'ouvidoria') {
        const imported: OuvidoriaRegistro[] = parsed.map((r) => ({
          id: r.id || generateId('ouv'),
          data_referencia: deriveTemporalFields(r.data_referencia || '2026-10-31').data_referencia,
          muito_satisfatorio: Number(r.muito_satisfatorio) || 0,
          satisfatorio: Number(r.satisfatorio) || 0,
          regular: Number(r.regular) || 0,
          ruim: Number(r.ruim) || 0,
          criticas_recorrentes: (r.criticas_recorrentes || '')
            .split('|')
            .map((x) => x.trim())
            .filter(Boolean),
          pontos_elogiados: (r.pontos_elogiados || '')
            .split('|')
            .map((x) => x.trim())
            .filter(Boolean),
          analise: r.analise || undefined,
        }));
        onUpdateDb(
          { ...db, ouvidoria: [...imported, ...db.ouvidoria] },
          `${imported.length} registro(s) de ouvidoria importado(s) via CSV.`
        );
      } else {
        const imported: AlertaEncaminhamento[] = parsed.map((r) => ({
          id: r.id || generateId('al'),
          data_referencia: deriveTemporalFields(r.data_referencia || '2026-10-31').data_referencia,
          prioridade: (['critica', 'alta', 'moderada', 'informativa'].includes(r.prioridade)
            ? r.prioridade
            : 'moderada') as PrioridadeAlerta,
          titulo: r.titulo || 'Alerta Importado',
          descricao: r.descricao || '',
          responsavel: r.responsavel || 'Gerência',
          status_deliberacao: (['pendente', 'em_andamento', 'deliberado', 'resolvido'].includes(
            r.status_deliberacao
          )
            ? r.status_deliberacao
            : 'pendente') as StatusDeliberacao,
        }));
        onUpdateDb(
          { ...db, alertas_encaminhamentos: [...imported, ...db.alertas_encaminhamentos] },
          `${imported.length} alerta(s) importado(s) via CSV.`
        );
      }
      onAuditAction?.(
        'FILE_UPLOAD',
        `csv_${csvTarget}`,
        db.id,
        `Importação CSV (${file.name}, ${parsed.length} linhas) em ${csvTarget} da unidade ${db.unidade.nome}.`
      );
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-[#0F4C5C]" />
          <h3 className="font-display text-base font-semibold text-slate-900">
            Importação, Exportação e Limpeza da Base
          </h3>
        </div>

        {(canDownload || (canUpload && (isMaster || (canGoals && canContracts)))) && (
          <div className="space-y-3 border-b border-slate-100 pb-4">
            <p className="text-xs font-semibold text-slate-700">Backup Completo JSON</p>
            <div className="flex flex-wrap gap-2.5">
              {canDownload && (
                <button
                  type="button"
                  onClick={handleExportJSON}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-3.5 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar Base JSON
                </button>
              )}
              {canUpload && (isMaster || (canGoals && canContracts)) && (
                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                  <Upload className="h-3.5 w-3.5" />
                  Importar JSON
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleImportJSON}
                    className="hidden"
                  />
                </label>
              )}
            </div>
          </div>
        )}

        {(canDownload || (canUpload && canGoals)) && (
          <div className="space-y-3 border-b border-slate-100 pb-4">
            <p className="text-xs font-semibold text-slate-700">
              Tabela Específica em CSV (variáveis primárias)
            </p>
            <select
              value={csvTarget}
              onChange={(e) => setCsvTarget(e.target.value as typeof csvTarget)}
              className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
            >
              <option value="indicadores_meta">Indicadores de Meta e Realizado</option>
              <option value="producao_especialidades">
                Produção Assistencial e Especialidades
              </option>
              <option value="producao_medica">Produção Médica por Profissional</option>
              <option value="ouvidoria">Ouvidoria</option>
              <option value="alertas_encaminhamentos">Alertas e Encaminhamentos</option>
            </select>
            <div className="flex flex-wrap gap-2.5">
              {canDownload && (
                <button
                  type="button"
                  onClick={handleExportCSV}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar CSV
                </button>
              )}
              {canUpload && canGoals && (
                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                  <Upload className="h-3.5 w-3.5" />
                  Importar CSV
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleImportCSV}
                    className="hidden"
                  />
                </label>
              )}
            </div>
          </div>
        )}

        {canDelete && (isMaster || canGoals) && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onOpenConfirmZero}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
              >
                <Eraser className="h-3.5 w-3.5" />
                Limpar Base / Zerar Dados
              </button>

              {isMaster && (
                !confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="text-xs font-medium text-slate-600 hover:underline cursor-pointer"
                  >
                    Restaurar dados iniciais (Julho a Novembro/2026)
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                    <span className="text-slate-700">Restaurar dados de Jul–Nov 2026?</span>
                    <button
                      type="button"
                      onClick={() => {
                        const fresh = resetDatabaseToSeed(db.id);
                        onUpdateDb(
                          fresh,
                          'Base restaurada para a série completa de Julho a Novembro/2026.'
                        );
                        onAuditAction?.(
                          'RECORD_UPDATED',
                          'unidade_base_completa',
                          db.id,
                          `Restauração da série inicial de Jul–Nov/2026 na unidade ${db.unidade.nome}.`
                        );
                        setConfirmReset(false);
                      }}
                      className="rounded bg-[#0F4C5C] px-2.5 py-1 font-semibold text-white cursor-pointer"
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                )
              )}
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Cloud className="h-4 w-4 text-[#0F4C5C]" />
          <h3 className="font-display text-base font-semibold text-slate-900">
            Sincronização em Nuvem (Firebase Firestore)
          </h3>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-teal-700" />
            Conta conectada: <span className="font-mono">{userEmail || '—'}</span>
          </div>
          <p>
            Projeto Firebase: <span className="font-mono">{FIREBASE_PROJECT_ID}</span>
          </p>
          <p>
            Estado da nuvem:{' '}
            <strong className={cloudInitialized ? 'text-teal-700' : 'text-amber-700'}>
              {cloudInitialized
                ? 'Sincronizado em tempo real com a nuvem'
                : 'Aguardando publicação inicial'}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          {isMaster && (
            <button
              type="button"
              disabled={isSyncingCloud}
              onClick={() => void onPublishCurrentToCloud()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] disabled:opacity-60 cursor-pointer"
            >
              <CloudUpload className="h-3.5 w-3.5" />
              {isSyncingCloud ? 'Sincronizando...' : 'Enviar Base Atual para a Nuvem'}
            </button>
          )}
          <button
            type="button"
            disabled={isSyncingCloud}
            onClick={() => void onReloadFromCloud()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Recarregar da Nuvem
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs leading-relaxed text-slate-600">
          <p className="font-semibold text-slate-800">Governança e Segurança de Dados</p>
          <p className="mt-1">
            Todas as gravações, importações, exportações e exclusões são validadas nas regras do Firebase Firestore e registradas com carimbo de data/hora na trilha de auditoria do portal.
          </p>
        </div>
      </div>
    </div>
  );
};
