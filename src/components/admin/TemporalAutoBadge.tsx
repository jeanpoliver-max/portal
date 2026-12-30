import React from 'react';
import { Sazonalidade } from '../../types/dashboard';
import { deriveTemporalFields, getRecordSeasonality } from '../../utils/temporal';

export const TemporalAutoBadge: React.FC<{
  dataRef: string;
  sazonalidades: Sazonalidade[];
}> = ({ dataRef, sazonalidades }) => {
  const t = deriveTemporalFields(dataRef);
  const saz = getRecordSeasonality({ data_referencia: t.data_referencia }, sazonalidades);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 tabular-nums">
      <span className="font-mono">
        Ano {t.ano} · {t.semestre}º Sem · Mês {String(t.mes).padStart(2, '0')} · Dia{' '}
        {String(t.dia).padStart(2, '0')}
      </span>
      <span aria-hidden="true" className="text-slate-300">
        |
      </span>
      {saz ? (
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
          <span
            className="h-2 w-2 rounded-xs"
            style={{ backgroundColor: saz.cor_destaque }}
          />
          Sazonalidade detectada: {saz.nome}
        </span>
      ) : (
        <span className="text-slate-500">Sazonalidade: Período regular</span>
      )}
    </div>
  );
};
