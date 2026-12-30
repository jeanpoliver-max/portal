import React, { useMemo, useState } from 'react';
import { Edit3, Plus, Trash2 } from 'lucide-react';
import {
  AuditEventType,
  DashboardDatabase,
  DashboardUnitDatabase,
  OuvidoriaRegistro,
} from '../../types/dashboard';
import {
  calculateOuvidoriaMetrics,
  deriveTemporalFields,
  formatDateBR,
  formatDiffBR,
  generateId,
} from '../../utils/temporal';
import { TemporalAutoBadge } from './TemporalAutoBadge';

interface AdminOuvidoriaTabProps {
  db: DashboardUnitDatabase;
  canGoals: boolean;
  canDelete: boolean;
  onUpdateDb: (nextDb: DashboardDatabase, toastMsg?: string) => void;
  onAuditAction?: (
    eventType: AuditEventType,
    targetEntity: string,
    targetId: string,
    actionSummary: string,
    metadata?: Record<string, string | number | boolean | null>
  ) => void;
}

export const AdminOuvidoriaTab: React.FC<AdminOuvidoriaTabProps> = ({
  db,
  canGoals,
  canDelete,
  onUpdateDb,
  onAuditAction,
}) => {
  const [ouvEditId, setOuvEditId] = useState<string | null>(null);
  const [ouvDataRef, setOuvDataRef] = useState('2026-10-31');
  const [ouvMuitoSat, setOuvMuitoSat] = useState('0');
  const [ouvSat, setOuvSat] = useState('0');
  const [ouvReg, setOuvReg] = useState('0');
  const [ouvRuim, setOuvRuim] = useState('0');
  const [ouvCriticas, setOuvCriticas] = useState('');
  const [ouvElogios, setOuvElogios] = useState('');
  const [ouvAnalise, setOuvAnalise] = useState('');

  const ouvPreview = useMemo(
    () =>
      calculateOuvidoriaMetrics(
        Number(ouvMuitoSat) || 0,
        Number(ouvSat) || 0,
        Number(ouvReg) || 0,
        Number(ouvRuim) || 0,
        db.meta_ouvidoria_pct
      ),
    [ouvMuitoSat, ouvSat, ouvReg, ouvRuim, db.meta_ouvidoria_pct]
  );

  const resetOuvForm = () => {
    setOuvEditId(null);
    setOuvMuitoSat('0');
    setOuvSat('0');
    setOuvReg('0');
    setOuvRuim('0');
    setOuvCriticas('');
    setOuvElogios('');
    setOuvAnalise('');
  };

  const handleSaveOuv = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals) return;
    const temp = deriveTemporalFields(ouvDataRef);
    const isEdit = Boolean(ouvEditId);
    const record: OuvidoriaRegistro = {
      id: ouvEditId || generateId('ouv'),
      data_referencia: temp.data_referencia,
      muito_satisfatorio: Number(ouvMuitoSat) || 0,
      satisfatorio: Number(ouvSat) || 0,
      regular: Number(ouvReg) || 0,
      ruim: Number(ouvRuim) || 0,
      criticas_recorrentes: ouvCriticas
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
      pontos_elogiados: ouvElogios
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
      analise: ouvAnalise.trim() || undefined,
    };
    const nextList = ouvEditId
      ? db.ouvidoria.map((item) => (item.id === ouvEditId ? record : item))
      : [record, ...db.ouvidoria];

    onUpdateDb(
      { ...db, ouvidoria: nextList },
      isEdit ? 'Registro de ouvidoria atualizado.' : 'Ouvidoria adicionada.'
    );
    onAuditAction?.(
      isEdit ? 'RECORD_UPDATED' : 'RECORD_CREATED',
      'ouvidoria',
      record.id,
      `${isEdit ? 'Atualização' : 'Inclusão'} de registro de Ouvidoria (${record.data_referencia}).`
    );
    resetOuvForm();
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSaveOuv}
        className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-base font-semibold text-slate-900">
            {ouvEditId
              ? 'Editar Registro de Ouvidoria'
              : 'Novo Lançamento de Ouvidoria (Contagens Brutas)'}
          </h3>
          <TemporalAutoBadge dataRef={ouvDataRef} sazonalidades={db.sazonalidades} />
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <div>
            <label className="block text-xs font-medium text-slate-700">Data</label>
            <input
              type="date"
              required
              value={ouvDataRef}
              onChange={(e) => setOuvDataRef(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Muito Satisfatório
            </label>
            <input
              type="number"
              min="0"
              required
              value={ouvMuitoSat}
              onChange={(e) => setOuvMuitoSat(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Satisfatório</label>
            <input
              type="number"
              min="0"
              required
              value={ouvSat}
              onChange={(e) => setOuvSat(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Regular</label>
            <input
              type="number"
              min="0"
              required
              value={ouvReg}
              onChange={(e) => setOuvReg(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Ruim</label>
            <input
              type="number"
              min="0"
              required
              value={ouvRuim}
              onChange={(e) => setOuvRuim(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Pontos Elogiados (um por linha)
            </label>
            <textarea
              rows={3}
              value={ouvElogios}
              onChange={(e) => setOuvElogios(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Críticas Recorrentes (uma por linha)
            </label>
            <textarea
              rows={3}
              value={ouvCriticas}
              onChange={(e) => setOuvCriticas(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">
            Análise da Competência
          </label>
          <input
            type="text"
            value={ouvAnalise}
            onChange={(e) => setOuvAnalise(e.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="text-xs text-slate-600 tabular-nums">
            Total (calc.):{' '}
            <strong className="font-mono text-slate-900">
              {ouvPreview.total_manifestacoes}
            </strong>{' '}
            · Satisfação (calc.):{' '}
            <strong
              className={`font-mono ${
                ouvPreview.status === 'acima_da_meta'
                  ? 'text-teal-700'
                  : ouvPreview.status === 'atencao'
                  ? 'text-amber-700'
                  : 'text-red-700'
              }`}
            >
              {ouvPreview.satisfacao_pct}%
            </strong>{' '}
            (Meta: {db.meta_ouvidoria_pct}% · Diferença:{' '}
            {formatDiffBR(ouvPreview.diferenca_meta_pp, 'p.p.', 1)})
          </div>
          <div className="flex gap-2">
            {ouvEditId && (
              <button
                type="button"
                onClick={resetOuvForm}
                className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
            )}
            <button
              type="submit"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              {ouvEditId ? 'Atualizar Ouvidoria' : 'Salvar Ouvidoria'}
            </button>
          </div>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
              <th className="px-4 py-3">Data</th>
              <th className="px-4 py-3 text-right">Total (Calc.)</th>
              <th className="px-4 py-3 text-right">Muito Sat.</th>
              <th className="px-4 py-3 text-right">Satisfatório</th>
              <th className="px-4 py-3 text-right">Regular</th>
              <th className="px-4 py-3 text-right">Ruim</th>
              <th className="px-4 py-3 text-right">% Satisfação (Calc.)</th>
              <th className="px-4 py-3 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {db.ouvidoria.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  Nenhum registro de ouvidoria cadastrado.
                </td>
              </tr>
            ) : (
              db.ouvidoria.map((o) => {
                const oc = calculateOuvidoriaMetrics(
                  o.muito_satisfatorio,
                  o.satisfatorio,
                  o.regular,
                  o.ruim,
                  db.meta_ouvidoria_pct
                );
                return (
                  <tr key={o.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono">{formatDateBR(o.data_referencia)}</td>
                    <td className="px-4 py-2.5 text-right font-mono">
                      {oc.total_manifestacoes}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono">{o.muito_satisfatorio}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{o.satisfatorio}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{o.regular}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{o.ruim}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-teal-700">
                      {oc.satisfacao_pct}%
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setOuvEditId(o.id);
                          setOuvDataRef(o.data_referencia);
                          setOuvMuitoSat(String(o.muito_satisfatorio));
                          setOuvSat(String(o.satisfatorio));
                          setOuvReg(String(o.regular));
                          setOuvRuim(String(o.ruim));
                          setOuvCriticas(o.criticas_recorrentes.join('\n'));
                          setOuvElogios(o.pontos_elogiados.join('\n'));
                          setOuvAnalise(o.analise ?? '');
                        }}
                        className="mr-2 text-slate-500 hover:text-teal-700 cursor-pointer"
                      >
                        <Edit3 className="inline h-3.5 w-3.5" />
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateDb(
                              {
                                ...db,
                                ouvidoria: db.ouvidoria.filter((x) => x.id !== o.id),
                              },
                              'Registro de ouvidoria removido.'
                            );
                            onAuditAction?.(
                              'RECORD_DELETED',
                              'ouvidoria',
                              o.id,
                              `Exclusão de registro de Ouvidoria (${o.data_referencia}).`
                            );
                          }}
                          className="text-slate-500 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="inline h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
