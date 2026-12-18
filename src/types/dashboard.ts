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

export type PortalRole = 'master_admin' | 'delegated_manager' | 'operator' | 'viewer';
export type PortalUserStatus = 'ativo' | 'inativo';

export interface UnitPermissionFlags {
  can_view: boolean;
  can_create_edit_goals: boolean;
  can_manage_contracts: boolean;
  can_download: boolean;
  can_upload: boolean;
  can_delete: boolean;
}

export type UnitPermissionsMap = Record<string, UnitPermissionFlags>;

export interface PortalUser {
  uid: string;
  email: string;
  nome: string;
  cargo: string;
  empresa: string;
  setor_unidade: string;
  role: PortalRole;
  status: PortalUserStatus;
  can_register_users: boolean;
  unit_permissions: UnitPermissionsMap;
  access_expires_at: string | null; // ISO UTC string ou null (vitalício / não expira)
  must_change_password: boolean;
  created_at: string;
  created_by_uid: string;
  created_by_nome: string;
  inactivated_at: string | null;
  inactivated_by_uid: string | null;
  inactivated_by_nome: string | null;
  lgpd_accepted_at: string | null;
  lgpd_version: string | null;
  last_login_at: string | null;
  updated_at: string;
}

export interface PortalInvite {
  id: string;
  email: string;
  nome: string;
  cargo: string;
  empresa: string;
  setor_unidade: string;
  role: Exclude<PortalRole, 'master_admin'> | 'master_admin';
  status: PortalUserStatus;
  can_register_users: boolean;
  unit_permissions: UnitPermissionsMap;
  access_expires_at: string | null;
  must_change_password: boolean;
  created_at: string;
  created_by_uid: string;
  created_by_nome: string;
}

export type AuditEventType =
  | 'LOGIN_SUCESSO'
  | 'LOGIN_BLOQUEADO_EXPIRADO'
  | 'LOGIN_BLOQUEADO_INATIVO'
  | 'LOGOUT'
  | 'PAGE_VIEW'
  | 'USER_CREATED'
  | 'USER_UPDATED'
  | 'USER_INACTIVATED'
  | 'PERMISSION_CHANGED'
  | 'RECORD_CREATED'
  | 'RECORD_UPDATED'
  | 'RECORD_DELETED'
  | 'FILE_UPLOAD'
  | 'FILE_DOWNLOAD'
  | 'LGPD_ACCEPTED';

export interface AuditLogEntry {
  id: string;
  timestamp: string; // ISO UTC
  actor_uid: string;
  actor_nome: string;
  actor_email: string;
  empresa: string;
  setor_unidade: string;
  event_type: AuditEventType;
  target_project_or_unit: string;
  target_entity: string;
  target_id: string;
  action_summary: string;
  route: string;
  metadata?: Record<string, string | number | boolean | null>;
}

