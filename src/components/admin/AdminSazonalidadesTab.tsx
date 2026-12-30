import React, { useState } from 'react';
import { CalendarRange, Edit3, Plus, Trash2 } from 'lucide-react';
import {
  AuditEventType,
  DashboardDatabase,
  DashboardUnitDatabase,
  Sazonalidade,
} from '../../types/dashboard';
import { formatDateBR, generateId } from '../../utils/temporal';

interface AdminSazonalidadesTabProps {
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

export const AdminSazonalidadesTab: React.FC<AdminSazonalidadesTabProps> = ({
  db,
  canGoals,
  canDelete,
  onUpdateDb,
  onAuditAction,
}) => {
  const [sazEditId, setSazEditId] = useState<string | null>(null);
  const [sazNome, setSazNome] = useState('');
  const [sazInicio, setSazInicio] = useState('2026-12-20');
  const [sazFim, setSazFim] = useState('2027-01-10');
  const [sazDesc, setSazDesc] = useState('');
  const [sazCor, setSazCor] = useState('#0D9488');

  const handleSaveSazonalidade = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals || !sazNome.trim() || !sazInicio || !sazFim) return;
    const isEdit = Boolean(sazEditId);
    const record: Sazonalidade = {
      id: sazEditId || generateId('saz'),
      nome: sazNome.trim(),
      data_inicio: sazInicio,
      data_fim: sazFim,
      descricao: sazDesc.trim(),
      cor_destaque: sazCor || '#0D9488',
    };
    const nextList = sazEditId
      ? db.sazonalidades.map((s) => (s.id === sazEditId ? record : s))
      : [...db.sazonalidades, record];

    onUpdateDb(
      { ...db, sazonalidades: nextList },
      isEdit ? 'Sazonalidade atualizada.' : 'Período sazonal cadastrado.'
    );
    onAuditAction?.(
      isEdit ? 'RECORD_UPDATED' : 'RECORD_CREATED',
      'sazonalidade',
      record.id,
      `${isEdit ? 'Atualização' : 'Inclusão'} do período sazonal "${record.nome}".`
    );
    setSazEditId(null);
    setSazNome('');
    setSazDesc('');
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSaveSazonalidade}
        className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <CalendarRange className="h-4 w-4 text-[#0F4C5C]" />
          <h3 className="font-display text-base font-semibold text-slate-900">
            {sazEditId
              ? 'Editar Período Sazonal / Festivo'
              : 'Cadastrar Sazonalidade ou Período Festivo'}
          </h3>
        </div>
        <p className="text-xs text-slate-500">
          Qualquer registro cuja data esteja entre Data Inicial e Data Final será automaticamente associado ao período sazonal correspondente.
        </p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-slate-700">
              Nome da Sazonalidade
            </label>
            <input
              type="text"
              required
              placeholder="Ex.: Temporada de Verão / Réveillon"
              value={sazNome}
              onChange={(e) => setSazNome(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Data Inicial</label>
            <input
              type="date"
              required
              value={sazInicio}
              onChange={(e) => setSazInicio(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Data Final</label>
            <input
              type="date"
              required
              value={sazFim}
              onChange={(e) => setSazFim(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-700">Descrição</label>
            <input
              type="text"
              value={sazDesc}
              onChange={(e) => setSazDesc(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Cor de Destaque
            </label>
            <input
              type="color"
              value={sazCor}
              onChange={(e) => setSazCor(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 p-1 cursor-pointer"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2">
          {sazEditId && (
            <button
              type="button"
              onClick={() => {
                setSazEditId(null);
                setSazNome('');
                setSazDesc('');
              }}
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
            {sazEditId ? 'Atualizar Sazonalidade' : 'Cadastrar Sazonalidade'}
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
              <th className="px-4 py-3">Período Sazonal</th>
              <th className="px-4 py-3">Início</th>
              <th className="px-4 py-3">Fim</th>
              <th className="px-4 py-3">Descrição</th>
              <th className="px-4 py-3 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {db.sazonalidades.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50">
                <td className="px-4 py-2.5 font-medium text-slate-900">
                  <span className="inline-flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-xs"
                      style={{ backgroundColor: s.cor_destaque }}
                    />
                    {s.nome}
                  </span>
                </td>
                <td className="px-4 py-2.5 font-mono">{formatDateBR(s.data_inicio)}</td>
                <td className="px-4 py-2.5 font-mono">{formatDateBR(s.data_fim)}</td>
                <td className="px-4 py-2.5 text-slate-600">{s.descricao}</td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => {
                      setSazEditId(s.id);
                      setSazNome(s.nome);
                      setSazInicio(s.data_inicio);
                      setSazFim(s.data_fim);
                      setSazDesc(s.descricao);
                      setSazCor(s.cor_destaque);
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
                            sazonalidades: db.sazonalidades.filter((x) => x.id !== s.id),
                          },
                          'Sazonalidade excluída.'
                        );
                        onAuditAction?.(
                          'RECORD_DELETED',
                          'sazonalidade',
                          s.id,
                          `Exclusão do período sazonal "${s.nome}".`
                        );
                      }}
                      className="text-slate-500 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="inline h-3.5 w-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
