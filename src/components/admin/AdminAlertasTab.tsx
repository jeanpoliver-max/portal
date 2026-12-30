import React, { useState } from 'react';
import { Edit3, Plus, Trash2 } from 'lucide-react';
import {
  AlertaEncaminhamento,
  AuditEventType,
  DashboardDatabase,
  DashboardUnitDatabase,
  PrioridadeAlerta,
  StatusDeliberacao,
} from '../../types/dashboard';
import { deriveTemporalFields, formatDateBR, generateId } from '../../utils/temporal';
import { TemporalAutoBadge } from './TemporalAutoBadge';

interface AdminAlertasTabProps {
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

export const AdminAlertasTab: React.FC<AdminAlertasTabProps> = ({
  db,
  canGoals,
  canDelete,
  onUpdateDb,
  onAuditAction,
}) => {
  const [alEditId, setAlEditId] = useState<string | null>(null);
  const [alDataRef, setAlDataRef] = useState('2026-10-31');
  const [alPrioridade, setAlPrioridade] = useState<PrioridadeAlerta>('alta');
  const [alTitulo, setAlTitulo] = useState('');
  const [alDescricao, setAlDescricao] = useState('');
  const [alResponsavel, setAlResponsavel] = useState('');
  const [alStatus, setAlStatus] = useState<StatusDeliberacao>('em_andamento');

  const resetAlForm = () => {
    setAlEditId(null);
    setAlTitulo('');
    setAlDescricao('');
    setAlResponsavel('');
    setAlPrioridade('alta');
    setAlStatus('em_andamento');
  };

  const handleSaveAlerta = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals || !alTitulo.trim()) return;
    const temp = deriveTemporalFields(alDataRef);
    const isEdit = Boolean(alEditId);
    const record: AlertaEncaminhamento = {
      id: alEditId || generateId('al'),
      data_referencia: temp.data_referencia,
      prioridade: alPrioridade,
      titulo: alTitulo.trim(),
      descricao: alDescricao.trim(),
      responsavel: alResponsavel.trim() || 'Gerência da Unidade',
      status_deliberacao: alStatus,
    };
    const nextList = alEditId
      ? db.alertas_encaminhamentos.map((item) => (item.id === alEditId ? record : item))
      : [record, ...db.alertas_encaminhamentos];

    onUpdateDb(
      { ...db, alertas_encaminhamentos: nextList },
      isEdit ? 'Alerta atualizado.' : 'Alerta cadastrado.'
    );
    onAuditAction?.(
      isEdit ? 'RECORD_UPDATED' : 'RECORD_CREATED',
      'alerta_encaminhamento',
      record.id,
      `${isEdit ? 'Atualização' : 'Inclusão'} do alerta "${record.titulo}".`
    );
    resetAlForm();
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSaveAlerta}
        className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-base font-semibold text-slate-900">
            {alEditId ? 'Editar Alerta / Encaminhamento' : 'Novo Alerta de Gestão'}
          </h3>
          <TemporalAutoBadge dataRef={alDataRef} sazonalidades={db.sazonalidades} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-medium text-slate-700">Data</label>
            <input
              type="date"
              required
              value={alDataRef}
              onChange={(e) => setAlDataRef(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Prioridade</label>
            <select
              value={alPrioridade}
              onChange={(e) => setAlPrioridade(e.target.value as PrioridadeAlerta)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
            >
              <option value="critica">Crítica</option>
              <option value="alta">Alta</option>
              <option value="moderada">Moderada</option>
              <option value="informativa">Informativa</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Status de Deliberação
            </label>
            <select
              value={alStatus}
              onChange={(e) => setAlStatus(e.target.value as StatusDeliberacao)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
            >
              <option value="pendente">Pendente</option>
              <option value="em_andamento">Em andamento</option>
              <option value="deliberado">Deliberado</option>
              <option value="resolvido">Resolvido</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Responsável</label>
            <input
              type="text"
              value={alResponsavel}
              onChange={(e) => setAlResponsavel(e.target.value)}
              placeholder="Ex.: Coordenação de Regulação"
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700">Título</label>
          <input
            type="text"
            required
            value={alTitulo}
            onChange={(e) => setAlTitulo(e.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700">
            Descrição e Encaminhamento
          </label>
          <textarea
            rows={3}
            required
            value={alDescricao}
            onChange={(e) => setAlDescricao(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs"
          />
        </div>
        <div className="flex justify-end gap-2">
          {alEditId && (
            <button
              type="button"
              onClick={resetAlForm}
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
            {alEditId ? 'Atualizar Alerta' : 'Cadastrar Alerta'}
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
              <th className="px-4 py-3">Data</th>
              <th className="px-4 py-3">Prioridade</th>
              <th className="px-4 py-3">Título</th>
              <th className="px-4 py-3">Deliberação</th>
              <th className="px-4 py-3 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {db.alertas_encaminhamentos.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  Nenhum alerta cadastrado.
                </td>
              </tr>
            ) : (
              db.alertas_encaminhamentos.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                    {formatDateBR(a.data_referencia)}
                  </td>
                  <td className="px-4 py-2.5 uppercase font-semibold">{a.prioridade}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{a.titulo}</td>
                  <td className="px-4 py-2.5 capitalize">
                    {a.status_deliberacao.replace('_', ' ')}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => {
                        setAlEditId(a.id);
                        setAlDataRef(a.data_referencia);
                        setAlPrioridade(a.prioridade);
                        setAlTitulo(a.titulo);
                        setAlDescricao(a.descricao);
                        setAlResponsavel(a.responsavel);
                        setAlStatus(a.status_deliberacao);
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
                              alertas_encaminhamentos: db.alertas_encaminhamentos.filter(
                                (x) => x.id !== a.id
                              ),
                            },
                            'Alerta excluído.'
                          );
                          onAuditAction?.(
                            'RECORD_DELETED',
                            'alerta_encaminhamento',
                            a.id,
                            `Exclusão do alerta "${a.titulo}".`
                          );
                        }}
                        className="text-slate-500 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="inline h-3.5 w-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
