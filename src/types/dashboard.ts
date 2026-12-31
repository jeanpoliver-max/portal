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

export interface IndicadorCatalogoItem {
  id: string;
  nome: string;
  unidade: string;
  modulo?: IndicadorMeta['modulo'];
  categoria?: string;
  meta_padrao?: number;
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
  partner_id?: string;
  partner_nome?: string;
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
  | 'contratos'
  | 'oficios_protocolos'
  | 'relatorio_atividades';

export type ChartTopicId = Exclude<
  PublicTopicId,
  'alertas_encaminhamentos' | 'contratos' | 'oficios_protocolos' | 'relatorio_atividades'
>;

export type ChartConfigMap = Record<ChartTopicId, ChartType>;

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

export type ProjetoVigenciaModelo =
  | 'prazo_determinado'
  | '5_anos_renovavel_anual'
  | '5_anos_direto_reajuste_anual'
  | 'outro';

export type ProjetoVigenciaStatus = 'ativo' | 'renovado' | 'encerrado';

export type ProjetoFase =
  | 'em_operacao'
  | 'prospect'
  | 'implantacao'
  | 'encerrado';

export type ProjetoTipo =
  | 'gestao_unidade'
  | 'verba_parlamentar'
  | 'contrato_privado'
  | 'convenio_especial';

export interface DashboardDatabase {
  id?: string;
  version: number;
  unidade: {
    nome: string;
    gestora: string;
    institution_id?: string;
    partner_id?: string;
    partner_nome?: string;
    municipio: string;
    competencia_destaque: string;
    projeto_fase?: ProjetoFase;
    projeto_tipo?: ProjetoTipo;
    origem_recurso?: string;
    valor_estimado_projeto?: number;
    data_prevista_assinatura?: string; // YYYY-MM-DD
    vigencia_inicio?: string; // YYYY-MM-DD
    vigencia_fim?: string; // YYYY-MM-DD
    vigencia_modelo?: ProjetoVigenciaModelo;
    vigencia_meses_ciclo?: number;
    vigencia_reajuste_anual?: boolean;
    vigencia_proximo_reajuste?: string; // YYYY-MM-DD
    vigencia_alerta_dias?: number;
    vigencia_status?: ProjetoVigenciaStatus;
    vigencia_observacao?: string;
  };
  meta_ouvidoria_pct: number; // Parâmetro global contratual (80%)
  sazonalidades: Sazonalidade[];
  indicadores_meta: IndicadorMeta[];
  producao_especialidades: ProducaoEspecialidade[];
  producao_medica: ProducaoMedica[];
  ouvidoria: OuvidoriaRegistro[];
  alertas_encaminhamentos: AlertaEncaminhamento[];
  contratos: ContratoUnidade[];
  catalogo_indicadores?: IndicadorCatalogoItem[];
  catalogo_unidades_medida?: string[];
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

export interface InstitutionPermissions {
  can_view: boolean;
  can_manage_institutions: boolean;
  can_manage_documents: boolean;
  can_manage_cnds: boolean;
  can_manage_municipalities: boolean;
  can_manage_contracts: boolean;
  can_manage_letters: boolean;
  can_upload: boolean;
  can_download: boolean;
  can_delete: boolean;
}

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
  allowed_institutions?: string[];
  institution_permissions?: InstitutionPermissions;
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
  allowed_institutions?: string[];
  institution_permissions?: InstitutionPermissions;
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
  institution_id?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

// --- Módulo Instituições ---

export type InstitutionStatus = 'ativo' | 'inativo';

export interface InstitutionFileAttachment {
  file_name?: string;
  file_type?: string;
  file_size?: number;
  storage_path?: string;
  storage_mode?: 'storage' | 'firestore';
  file_parts?: number;
}

export type InstitutionEntityType = 'instituicao' | 'parceiro';

export interface Institution {
  id: string;
  entity_type?: InstitutionEntityType;
  segmento?: string;
  nome_fantasia: string;
  razao_social: string;
  cnpj: string;
  municipio_sede: string;
  uf: string;
  status: InstitutionStatus;
  cnd_alerta_dias_padrao: number;
  responsavel_legal?: string;
  email_contato?: string;
  telefone_contato?: string;
  observacoes?: string;
  linked_unit_ids?: string[];
  created_at: string;
  created_by_uid: string;
  created_by_nome: string;
  updated_at: string;
  updated_by_uid?: string;
}

export type InstitutionDocumentCategory =
  | 'Estatuto Social'
  | 'Contrato Social'
  | 'Cartão CNPJ'
  | 'Atas'
  | 'Diretoria'
  | 'Procurações'
  | 'CEBAS / Qualificações'
  | 'Certificações / Licenças'
  | 'Documentos Fiscais'
  | 'Outros';

export interface InstitutionDocument extends InstitutionFileAttachment {
  id: string;
  institution_id: string;
  titulo: string;
  categoria: InstitutionDocumentCategory;
  data_documento: string; // YYYY-MM-DD
  versao: string;
  descricao?: string;
  uploaded_by_uid: string;
  uploaded_by_nome: string;
  created_at: string;
  updated_at: string;
}

export type InstitutionCndSemaphore = 'verde' | 'amarelo' | 'vermelho';

export interface InstitutionCnd extends InstitutionFileAttachment {
  id: string;
  institution_id: string;
  tipo_nome: string;
  orgao_emissor: string;
  numero_controle: string;
  data_emissao: string; // YYYY-MM-DD
  data_vencimento: string; // YYYY-MM-DD
  dias_para_alerta: number;
  observacoes?: string;
  is_current: boolean;
  versao: number;
  parent_cnd_id?: string | null;
  renewed_at?: string | null;
  uploaded_by_uid: string;
  uploaded_by_nome: string;
  created_at: string;
  updated_at: string;
}

export type MunicipalityStatus =
  | 'Qualificado'
  | 'Aguardando Retorno'
  | 'Ativo (Com Contrato)'
  | 'Inativo / Descadastrado';

export interface Municipality extends InstitutionFileAttachment {
  id: string;
  institution_id: string;
  nome: string;
  uf: string;
  esfera_orgao: string;
  status: MunicipalityStatus;
  data_protocolo?: string; // YYYY-MM-DD
  data_qualificacao?: string; // YYYY-MM-DD
  numero_processo?: string;
  observacoes?: string;
  created_by_uid: string;
  created_by_nome: string;
  created_at: string;
  updated_at: string;
}

export type InstitutionContractStatus = 'Vigente' | 'A Vencer' | 'Encerrado' | 'Rescindido';

export interface InstitutionContract extends InstitutionFileAttachment {
  id: string;
  institution_id: string;
  municipality_id: string;
  municipality_nome: string;
  unit_id?: string | null;
  unit_nome?: string | null;
  numero_contrato: string;
  objeto: string;
  data_inicio: string; // YYYY-MM-DD
  data_fim: string; // YYYY-MM-DD
  dias_para_alerta: number;
  valor_global?: number | null;
  valor_mensal?: number | null;
  status_manual: 'Ativo' | 'Rescindido';
  observacoes?: string;
  uploaded_by_uid: string;
  uploaded_by_nome: string;
  created_at: string;
  updated_at: string;
}

export type OfficialLetterDocType =
  | 'Ofício'
  | 'Orçamento'
  | 'Proposta'
  | 'Contrato'
  | 'Outro';

export type OfficialLetterStatus =
  | 'Enviado'
  | 'Protocolado'
  | 'Respondido'
  | 'Pendente de Retorno';

export interface OfficialLetter extends InstitutionFileAttachment {
  id: string;
  institution_id: string;
  municipality_id: string;
  municipality_nome: string;
  unit_id?: string | null;
  unit_nome?: string | null;
  contract_id?: string | null;
  contract_numero?: string | null;
  tipo_documento?: OfficialLetterDocType;
  valor_estimado?: number | null;
  data_validade?: string | null; // YYYY-MM-DD
  numero_ano: string;
  data_emissao: string; // YYYY-MM-DD
  assunto: string;
  destinatario: string;
  status: OfficialLetterStatus;
  observacoes?: string;
  proof_file_name?: string;
  proof_file_type?: string;
  proof_file_size?: number;
  proof_storage_path?: string;
  proof_storage_mode?: 'storage' | 'firestore';
  proof_file_parts?: number;
  uploaded_by_uid: string;
  uploaded_by_nome: string;
  created_at: string;
  updated_at: string;
}

// --- Módulo Financeiro (Despesas da Unidade) & Relatório Mensal de Atividades ---

export type FinancialExpenseStatus = 'Prevista' | 'Paga' | 'Pendente' | 'Cancelada';

export interface FinancialExpense extends InstitutionFileAttachment {
  id: string;
  institution_id: string;
  unit_id: string;
  competencia: string; // YYYY-MM
  data_lancamento: string; // YYYY-MM-DD
  categoria: string;
  fornecedor: string;
  descricao: string;
  numero_documento?: string;
  valor: number;
  status: FinancialExpenseStatus;
  observacoes?: string;
  created_by_uid: string;
  created_by_nome: string;
  created_at: string;
  updated_at: string;
}

export type ActivityReportStatus = 'rascunho' | 'finalizado' | 'entregue';

export type ActivityItemStatus = 'Concluída' | 'Em andamento' | 'Pendente';

export interface ActivityItem {
  id: string;
  titulo: string;
  descricao: string;
  periodo: string;
  responsavel: string;
  status: ActivityItemStatus;
}

export interface ActivityDeliverable {
  id: string;
  indicador: string;
  meta: string;
  entregue: string;
  observacao?: string;
}

export type ActivityAttachmentCategory =
  | 'Comprovante de Despesa'
  | 'Nota Fiscal'
  | 'Evidência de Atividade'
  | 'Outros';

export interface ActivityReportAttachment {
  id: string;
  categoria: ActivityAttachmentCategory;
  descricao: string;
  data: string; // YYYY-MM-DD
  valor?: number | null;
  file_name: string;
  file_type: string;
  file_size: number;
  storage_path?: string;
  storage_mode: 'storage' | 'firestore';
  file_parts?: number;
  uploaded_by_uid: string;
  uploaded_by_nome: string;
  uploaded_at: string;
}

export interface ActivityReport {
  id: string;
  institution_id: string;
  unit_id: string;
  unit_nome: string;
  gestora_nome: string;
  municipio: string;
  competencia: string; // YYYY-MM
  titulo: string;
  contrato_referencia?: string;
  repasse_previsto?: number | null;
  responsavel_tecnico: string;
  resumo_executivo: string;
  atividades: ActivityItem[];
  entregas: ActivityDeliverable[];
  recomendacoes: string;
  linked_expense_ids: string[];
  attachments: ActivityReportAttachment[];
  status: ActivityReportStatus;
  delivered_at?: string | null;
  delivered_by_uid?: string | null;
  delivered_by_nome?: string | null;
  created_by_uid: string;
  created_by_nome: string;
  created_at: string;
  updated_at: string;
}

// --- Solicitação de Reembolso (dentro do grupo Relatório de Atividades + Google Drive) ---

export type ReimbursementStatus = 'rascunho' | 'enviado' | 'aprovado' | 'pago';

export interface ReimbursementItem {
  id: string;
  qtde: number;
  doc: string; // Ex.: CF, NF, PED, REC, PIX
  descricao: string;
  valor_unit?: number | null;
  valor_total: number;
}

export interface ReimbursementDriveReceipt {
  id: string;
  drive_file_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  web_view_link: string;
  doc_tipo?: string;
  descricao_item?: string;
  valor?: number | null;
  uploaded_at: string;
  uploaded_by_nome: string;
}

export interface ReimbursementRequest {
  id: string;
  institution_id: string;
  unit_id: string;
  unit_nome: string;
  destinatario_instituicao: string;
  numero_sequencial: number;
  numero_formatado: string; // Ex.: 001
  competencia: string; // YYYY-MM
  data_emissao: string; // YYYY-MM-DD
  solicitante: string;
  cargo: string;
  telefone: string;
  banco: string;
  agencia: string;
  conta_corrente: string;
  cpf_cnpj: string;
  finalidade: string;
  itens: ReimbursementItem[];
  subtotal: number;
  desconto: number;
  valor_total_despesas: number;
  drive_folder_id?: string | null;
  drive_folder_url?: string | null;
  drive_receipts: ReimbursementDriveReceipt[];
  observacoes?: string;
  status: ReimbursementStatus;
  created_by_uid: string;
  created_by_nome: string;
  created_at: string;
  updated_at: string;
}

// --- Ofícios, Propostas, Orçamentos e Protocolos Vinculados da Unidade (Google Drive) ---

export type UnitDocumentCategory =
  | 'oficio'
  | 'proposta'
  | 'orcamento'
  | 'protocolo_avulso'
  | 'parecer_nota'
  | 'outro';

export type UnitDocumentStatus =
  | 'rascunho'
  | 'emitido'
  | 'protocolado'
  | 'respondido'
  | 'arquivado';

export interface UnitDocumentRecord {
  id: string;
  unit_id: string;
  categoria: UnitDocumentCategory;
  numero_documento: string;
  data_documento: string; // YYYY-MM-DD
  assunto: string;
  destinatario: string;
  responsavel: string;
  valor_referencia?: number | null;
  status: UnitDocumentStatus;
  observacoes?: string;
  // Pasta e documento principal no Google Drive
  drive_folder_id?: string | null;
  drive_folder_url?: string | null;
  arquivo_drive_id?: string | null;
  arquivo_nome?: string | null;
  arquivo_mime?: string | null;
  arquivo_tamanho?: number | null;
  arquivo_web_view_link?: string | null;
  arquivo_compartilhado_link?: boolean;
  // Protocolo vinculado ao documento principal
  protocolo_numero?: string | null;
  protocolo_data?: string | null; // YYYY-MM-DD
  protocolo_orgao_local?: string | null;
  protocolo_recebido_por?: string | null;
  protocolo_drive_id?: string | null;
  protocolo_arquivo_nome?: string | null;
  protocolo_arquivo_mime?: string | null;
  protocolo_arquivo_tamanho?: number | null;
  protocolo_web_view_link?: string | null;
  publico: boolean;
  created_by_uid: string;
  created_by_nome: string;
  created_at: string;
  updated_at: string;
}

// --- Módulo Licitações (com Importação de Edital por IA) ---

export type LicitacaoModalidade =
  | 'Pregão Eletrônico'
  | 'Concorrência'
  | 'Dispensa'
  | 'Credenciamento'
  | 'Chamamento Público / Credenciamento'
  | 'Outro';

export type LicitacaoStatusAnalise =
  | 'Não Analisado'
  | 'Em Análise'
  | 'Apto / Participar'
  | 'Descartado'
  | 'Em Disputa'
  | 'Homologado'
  | 'Encerrado';

export interface LicitacaoAiExtractionResult {
  numero_edital: string;
  orgao: string;
  estado: string;
  municipio: string;
  modalidade: LicitacaoModalidade;
  data_sessao: string; // YYYY-MM-DDTHH:mm ou ""
  valor_estimado: number | null;
  resumo: string;
}

export interface LicitacaoDocumentoLink {
  id: string;
  tipo: string;
  titulo: string;
  url: string;
}

export interface LicitacaoEspecialidadeValor {
  id: string;
  especialidade: string;
  valor_hora: number | null;
  unidade_valor: string; // ex.: "por hora", "plantão 12h", "plantão 24h", "consulta", "mensal", "valor fixo"
  observacao: string;
}

export interface LicitacaoRecord {
  id: string;
  numero_edital: string;
  orgao: string;
  estado: string; // UF 2 letras ou ""
  municipio: string;
  modalidade: LicitacaoModalidade;
  data_sessao: string; // YYYY-MM-DDTHH:mm ou ""
  data_limite_credenciamento?: string; // YYYY-MM-DD ou YYYY-MM-DDTHH:mm ou ""
  valor_estimado: number | null;
  resumo: string;
  especialidades_valores?: LicitacaoEspecialidadeValor[];
  whatsapp_contato?: string;
  status_analise: LicitacaoStatusAnalise;
  arquivo_origem: string;
  arquivo_tamanho_bytes: number | null;
  origem_carregamento: string;
  data_importacao: string; // ISO ou ""
  link_drive: string;
  caminho_drive: string;
  documentos_links?: LicitacaoDocumentoLink[];
  resumo_pdf_nome?: string;
  resumo_pdf_tipo?: string;
  resumo_pdf_tamanho?: number | null;
  resumo_pdf_partes?: number | null;
  share_token?: string;
  share_ativo?: boolean;
  share_permitir_pdf?: boolean;
  share_destinatario?: string;
  share_updated_at?: string;
  unidade_id: string;
  unidade_nome: string;
  participantes_ids?: string[];
  participantes_nomes?: string[];
  preenchido_por_ia: boolean;
  observacoes: string;
  created_by_uid: string;
  created_by_nome: string;
  created_at: string;
  updated_by_uid: string;
  updated_by_nome: string;
  updated_at: string;
}

export interface PublicLicitacaoShare {
  token: string;
  licitacao_id: string;
  ativo: boolean;
  numero_edital: string;
  orgao: string;
  estado: string;
  municipio: string;
  modalidade: LicitacaoModalidade;
  data_sessao: string;
  data_limite_credenciamento: string;
  valor_estimado: number | null;
  resumo: string;
  especialidades_valores: LicitacaoEspecialidadeValor[];
  whatsapp_contato: string;
  destinatario_nome: string;
  permitir_download_pdf: boolean;
  resumo_pdf_nome: string;
  resumo_pdf_tipo: string;
  resumo_pdf_tamanho: number | null;
  resumo_pdf_partes: number | null;
  created_by_uid: string;
  updated_at: string;
}


