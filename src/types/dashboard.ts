export type Semestre = 1 | 2;

export interface TemporalFields {
  data_referencia: string; // YYYY-MM-DD (única entrada temporal manual)
}

export interface DerivedTemporal {
  data_referencia: string;
  ano: number;
  semestre: Semestre;
  mes: number; // 1..12
  dia: number; // 1..31
}

export interface Sazonalidade {
  id: string;
  nome: string;
  data_inicio: string; // YYYY-MM-DD
  data_fim: string; // YYYY-MM-DD
  descricao: string;
  cor_destaque: string; // Hex color
}

export type StatusMeta = 'acima_da_meta' | 'atencao' | 'critico';

// Variáveis primárias apenas (percentuais, diferenças e status calculados em tempo real)
export interface IndicadorMeta extends TemporalFields {
  id: string;
  modulo: 'resumo' | 'mensal' | 'educacao';
  nome: string;
  categoria: string;
  valor_realizado: number;
  meta: number;
  unidade: string;
  observacao?: string;
}

// Variáveis primárias apenas (faltas, % absenteísmo, % atingimento e diferenças calculados em tempo real)
export interface ProducaoEspecialidade extends TemporalFields {
  id: string;
  tipo: 'assistencial' | 'especialidade' | 'diagnostico';
  servico: string;
  realizados: number;
  meta: number;
  vagas_ofertadas: number;
  agendados: number;
  observacao?: string;
}

export interface ProducaoMedica extends TemporalFields {
  id: string;
  especialidade: string;
  nome_profissional: string;
  quantidade_realizada: number;
  meta_referencia: number;
  detalhamento: string;
}

// Variáveis primárias apenas (total, % satisfação e diferença vs meta calculados em tempo real)
export interface OuvidoriaRegistro extends TemporalFields {
  id: string;
  muito_satisfatorio: number;
  satisfatorio: number;
  regular: number;
  ruim: number;
  criticas_recorrentes: string[];
  pontos_elogiados: string[];
  analise?: string;
}

export type PrioridadeAlerta = 'critica' | 'alta' | 'moderada' | 'informativa';
export type StatusDeliberacao = 'pendente' | 'em_andamento' | 'deliberado' | 'resolvido';

export interface AlertaEncaminhamento extends TemporalFields {
  id: string;
  prioridade: PrioridadeAlerta;
  titulo: string;
  descricao: string;
  responsavel: string;
  status_deliberacao: StatusDeliberacao;
}

export type ChartType =
  | 'bar_vertical'
  | 'bar_horizontal'
  | 'line_target'
  | 'pie_donut'
  | 'area'
  | 'kpi_progress'
  | 'table';

export type ContratoStatusNivel = 'verde' | 'amarelo' | 'vermelho';
export type ContratoSituacao = 'ativo' | 'distratado' | 'substituido';

export interface ContratoUnidade {
  id: string;
  numero_contrato?: string;
  categoria?: string;
  nome_fantasia: string;
  cnpj: string;
  valor: number;
  data_inicio: string; // YYYY-MM-DD
  data_fim: string; // YYYY-MM-DD
  prazo_indeterminado?: boolean;
  situacao_contratual?: ContratoSituacao;
  objeto?: string;
  contrato_mae_id?: string; // Referência permanente ao primeiro contrato (Contrato Mãe)
  contrato_mae_rotulo?: string;
  ordem_renovacao: number; // 1 = Contrato original (Mãe), >=2 = Renovação
  arquivo_nome?: string;
  arquivo_tipo?: string;
  arquivo_tamanho?: number;
  arquivo_partes?: number;
  observacao?: string;
}

export type PublicTopicId =
  | 'resumo_executivo'
  | 'visao_mensal'
  | 'producao_assistencial'
  | 'servicos_agenda'
  | 'producao_medica'
  | 'ouvidoria'
  | 'educacao_permanente'
  | 'alertas_encaminhamentos'
  | 'contratos';

export type ChartConfigMap = Record<
  Exclude<PublicTopicId, 'alertas_encaminhamentos' | 'contratos'>,
  ChartType
>;

export interface AnalisesGestao {
  resumo_executivo: string;
  visao_mensal: string;
  producao_assistencial: string;
  servicos_agenda: string;
  producao_medica: string;
  ouvidoria: string;
  educacao_permanente: string;
  alertas_encaminhamentos: string;
}

export interface DashboardDatabase {
  id?: string;
  version: number;
  unidade: {
    nome: string;
    gestora: string;
    municipio: string;
    competencia_destaque: string;
  };
  meta_ouvidoria_pct: number; // Parâmetro global contratual (80%)
  sazonalidades: Sazonalidade[];
  indicadores_meta: IndicadorMeta[];
  producao_especialidades: ProducaoEspecialidade[];
  producao_medica: ProducaoMedica[];
  ouvidoria: OuvidoriaRegistro[];
  alertas_encaminhamentos: AlertaEncaminhamento[];
  contratos: ContratoUnidade[];
  chart_preferences: ChartConfigMap;
  analises_gestao: AnalisesGestao;
}

export interface DashboardUnitDatabase extends DashboardDatabase {
  id: string;
}

export interface MultiUnitStore {
  version: number;
  units: DashboardUnitDatabase[];
}

export interface FilterState {
  ano: number | 'todos';
  semestre: Semestre | 'todos';
  mes: number | 'todos';
  dia: number | 'todos';
  sazonalidade_id: string | 'todas';
}

export type AdminSectionId =
  | 'unidades'
  | 'contratos'
  | 'indicadores_meta'
  | 'producao_especialidades'
  | 'producao_medica'
  | 'ouvidoria'
  | 'alertas_encaminhamentos'
  | 'sazonalidades'
  | 'graficos_analises'
  | 'dados_seguranca';
