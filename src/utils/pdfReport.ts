import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ContratoUnidade,
  FilterState,
  PublicTopicId,
  Sazonalidade,
} from '../types/dashboard';
import {
  evaluateContractStatus,
  formatCurrencyBR,
  formatDateBR,
  formatNumberBR,
  getMonthLabel,
  getSupersededContractIds,
  isClosedHistoricalContract,
} from './temporal';

export interface PdfReportKpi {
  label: string;
  value: string;
  detail?: string;
}

export interface PdfReportPayload {
  topicId: PublicTopicId;
  topicTitle: string;
  unidadeNome: string;
  gestoraNome: string;
  municipio: string;
  filters: FilterState;
  sazonalidades: Sazonalidade[];
  kpis: PdfReportKpi[];
  autoSummary: string;
  managementAnalysis: string;
  tableHeaders: string[];
  tableRows: (string | number)[][];
  tableTitle: string;
  chartContainerEl: HTMLElement | null;
  fileNameSuffix?: string;
}

export type ContractPdfScope =
  | 'ativos'
  | 'inativos'
  | 'todos'
  | 'verde'
  | 'amarelo'
  | 'vermelho';

export function getContractPdfScopeLabel(scope: ContractPdfScope): string {
  switch (scope) {
    case 'ativos':
      return 'Ativos';
    case 'inativos':
      return 'Inativos / Encerrados';
    case 'verde':
      return 'Ativos — Verde (> 20d)';
    case 'amarelo':
      return 'Ativos — Amarelo (11 a 20d)';
    case 'vermelho':
      return 'Ativos — Vermelho (até 10d / venc.)';
    case 'todos':
      return 'Todos';
  }
}

interface CapturedChartImage {
  title: string;
  dataUrl: string;
  width: number;
  height: number;
}

async function svgElementToPngDataUrl(svg: SVGSVGElement): Promise<CapturedChartImage | null> {
  const rect = svg.getBoundingClientRect();
  const width = Math.max(Math.round(rect.width), 600);
  const height = Math.max(Math.round(rect.height), 280);

  const cloned = svg.cloneNode(true) as SVGSVGElement;
  cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  cloned.setAttribute('width', String(width));
  cloned.setAttribute('height', String(height));

  // Ensure text elements have explicit readable font family when serialized
  const textNodes = cloned.querySelectorAll('text');
  textNodes.forEach((node) => {
    if (!node.getAttribute('font-family')) {
      node.setAttribute('font-family', 'sans-serif');
    }
  });

  const serializer = new XMLSerializer();
  const svgString = serializer.serializeToString(cloned);
  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    const scale = 2; // Retina crispness
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/png');
    const wrapper = svg.closest('[data-pdf-chart]');
    const title = wrapper?.getAttribute('data-chart-title') || 'Gráfico de Indicadores';
    return { title, dataUrl, width, height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function captureRenderedCharts(container: HTMLElement | null): Promise<CapturedChartImage[]> {
  if (!container) return [];
  const chartBoxes = Array.from(container.querySelectorAll('[data-pdf-chart]'));
  const results: CapturedChartImage[] = [];

  for (const box of chartBoxes) {
    const svg = box.querySelector('svg.recharts-surface') as SVGSVGElement | null;
    if (svg) {
      const captured = await svgElementToPngDataUrl(svg);
      if (captured) {
        results.push(captured);
      }
    }
  }
  return results;
}

export function describeActiveFilters(
  filters: FilterState,
  sazonalidades: Sazonalidade[]
): string[] {
  const parts: string[] = [];
  parts.push(`Ano: ${filters.ano === 'todos' ? 'Todos' : filters.ano}`);
  parts.push(
    `Semestre: ${filters.semestre === 'todos' ? 'Todos' : `${filters.semestre}º Semestre`}`
  );
  parts.push(
    `Mês: ${filters.mes === 'todos' ? 'Todos' : getMonthLabel(filters.mes)}`
  );
  parts.push(
    `Dia: ${filters.dia === 'todos' ? 'Todos' : String(filters.dia).padStart(2, '0')}`
  );

  if (filters.sazonalidade_id === 'todas') {
    parts.push('Sazonalidade: Todas');
  } else {
    const saz = sazonalidades.find((s) => s.id === filters.sazonalidade_id);
    if (saz) {
      parts.push(
        `Sazonalidade: ${saz.nome} (${formatDateBR(saz.data_inicio)} a ${formatDateBR(saz.data_fim)})`
      );
    }
  }
  return parts;
}

export async function generateDashboardPdfReport(payload: PdfReportPayload): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  // Header Banner (3 stacked rows — prevents horizontal text overlap)
  const bannerHeight = 33;
  doc.setFillColor(0, 96, 158); // #00609e Hemera institutional blue
  doc.rect(0, 0, pageWidth, bannerHeight, 'F');

  const nowStr = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date());

  // Row 1: Unit name (left, clamped) + Timestamp (right)
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  const rightReserve = 50;
  const unitTitleLine =
    doc.splitTextToSize(payload.unidadeNome, contentWidth - rightReserve)[0] ||
    payload.unidadeNome;
  doc.text(unitTitleLine, margin, 10.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(224, 242, 254);
  doc.text(`Gerado em: ${nowStr}`, pageWidth - margin, 10.5, { align: 'right' });

  // Row 2: Gestora | Município (full width, clamped)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(224, 242, 254);
  const subtitleText = `${payload.gestoraNome}  |  ${payload.municipio}`;
  const subtitleLine =
    doc.splitTextToSize(subtitleText, contentWidth)[0] || subtitleText;
  doc.text(subtitleLine, margin, 18);

  // Row 3: Report label + Module (full width, clamped — never collides with Row 2)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  const moduleText = `Relatório Executivo  |  Módulo: ${payload.topicTitle}`;
  const moduleLine =
    doc.splitTextToSize(moduleText, contentWidth)[0] || moduleText;
  doc.text(moduleLine, margin, 25.5);

  let cursorY = bannerHeight + 8;

  // Module Title + Active Filters Strip
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  const sectionTitleLine =
    doc.splitTextToSize(payload.topicTitle, contentWidth)[0] || payload.topicTitle;
  doc.text(sectionTitleLine, margin, cursorY);
  cursorY += 5.5;

  const filterLines = describeActiveFilters(payload.filters, payload.sazonalidades);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  const filterBoxText = `Filtros aplicados: ${filterLines.join('   |   ')}`;
  const splitFilter = doc.splitTextToSize(filterBoxText, contentWidth - 6);
  const filterBoxH = splitFilter.length * 4.5 + 5;
  doc.roundedRect(margin, cursorY, contentWidth, filterBoxH, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(splitFilter, margin + 3, cursorY + 5);
  cursorY += filterBoxH + 6;

  // Auto-generated Executive Summary (only when records exist in the filtered scope)
  if (payload.autoSummary.trim()) {
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('Resumo Executivo Automático do Recorte', margin, cursorY);
    cursorY += 4.5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(51, 65, 85);
    const summaryLines = doc.splitTextToSize(payload.autoSummary, contentWidth);
    doc.text(summaryLines, margin, cursorY);
    cursorY += summaryLines.length * 4.4 + 4;
  }

  if (payload.managementAnalysis.trim()) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(0, 96, 158);
    doc.text('Leitura de Gestão Registrada:', margin, cursorY);
    cursorY += 4.2;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(71, 85, 105);
    const analysisLines = doc.splitTextToSize(payload.managementAnalysis, contentWidth);
    doc.text(analysisLines, margin, cursorY);
    cursorY += analysisLines.length * 4.2 + 5;
  }

  // KPI Grid (up to 4 per row)
  if (payload.kpis.length > 0) {
    const cols = Math.min(payload.kpis.length, 4);
    const gap = 3;
    const cardW = (contentWidth - gap * (cols - 1)) / cols;
    const cardH = 19;

    if (cursorY + cardH > pageHeight - 20) {
      doc.addPage();
      cursorY = 16;
    }

    payload.kpis.slice(0, 4).forEach((kpi, idx) => {
      const x = margin + idx * (cardW + gap);
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(x, cursorY, cardW, cardH, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      const labelTrim = doc.splitTextToSize(kpi.label, cardW - 5)[0] || kpi.label;
      doc.text(labelTrim, x + 2.5, cursorY + 5);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11.5);
      doc.setTextColor(15, 23, 42);
      doc.text(kpi.value, x + 2.5, cursorY + 11.5);

      if (kpi.detail) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(13, 148, 136);
        const detailTrim = doc.splitTextToSize(kpi.detail, cardW - 5)[0] || kpi.detail;
        doc.text(detailTrim, x + 2.5, cursorY + 16.5);
      }
    });
    cursorY += cardH + 7;
  }

  // Rendered Charts
  const charts = await captureRenderedCharts(payload.chartContainerEl);
  for (const chart of charts) {
    const aspect = chart.height / chart.width;
    const renderW = contentWidth;
    const renderH = Math.min(Math.max(renderW * aspect, 52), 92);

    if (cursorY + renderH + 14 > pageHeight - 16) {
      doc.addPage();
      cursorY = 16;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(chart.title, margin, cursorY);
    cursorY += 3;

    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, cursorY, renderW, renderH);
    doc.addImage(chart.dataUrl, 'PNG', margin + 1, cursorY + 1, renderW - 2, renderH - 2);
    cursorY += renderH + 7;
  }

  // Data Table
  if (payload.tableHeaders.length > 0 && payload.tableRows.length > 0) {
    if (cursorY + 25 > pageHeight - 16) {
      doc.addPage();
      cursorY = 16;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(payload.tableTitle, margin, cursorY);
    cursorY += 3;

    autoTable(doc, {
      startY: cursorY,
      head: [payload.tableHeaders],
      body: payload.tableRows.map((row) => row.map((cell) => String(cell))),
      margin: { left: margin, right: margin },
      styles: {
        font: 'helvetica',
        fontSize: 8,
        cellPadding: 2.5,
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [0, 96, 158],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
    });
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Nenhum registro tabular encontrado para os filtros selecionados (${formatNumberBR(0)} registros).`,
      margin,
      cursorY + 4
    );
  }

  // Page numbers footer
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${payload.unidadeNome} · ${payload.gestoraNome} · Prestação de Contas`,
      margin,
      pageHeight - 8
    );
    doc.text(`Página ${i} de ${pageCount}`, pageWidth - margin, pageHeight - 8, {
      align: 'right',
    });
  }

  const fileSlug = payload.topicId.replace(/_/g, '-');
  const suffixPart = payload.fileNameSuffix ? `-${payload.fileNameSuffix}` : '';
  const dateSuffix = new Date().toISOString().slice(0, 10);
  doc.save(`relatorio-upa-${fileSlug}${suffixPart}-${dateSuffix}.pdf`);
}

export function buildContractsPdfPayload(params: {
  unidadeNome: string;
  gestoraNome: string;
  municipio: string;
  contratos: ContratoUnidade[];
  filters: FilterState;
  sazonalidades: Sazonalidade[];
  includeRenewedHistory?: boolean;
  scopeMode?: ContractPdfScope;
}): PdfReportPayload {
  const {
    unidadeNome,
    gestoraNome,
    municipio,
    contratos,
    filters,
    sazonalidades,
    includeRenewedHistory = true,
  } = params;

  const effectiveScope: ContractPdfScope =
    params.scopeMode ?? (includeRenewedHistory ? 'todos' : 'ativos');
  const scopeLabel = getContractPdfScopeLabel(effectiveScope);

  // Always compute supersededIds on the FULL contract list so isolated exports
  // (e.g. only "Inativos") still label superseded renewals accurately.
  const supersededIds = getSupersededContractIds(contratos);
  const isHistorical = (c: ContratoUnidade) =>
    supersededIds.has(c.id) || isClosedHistoricalContract(c);

  const activeContracts = contratos.filter((c) => !isHistorical(c));
  const historicalContracts = contratos.filter((c) => isHistorical(c));

  const listForReport = contratos.filter((c) => {
    const hist = isHistorical(c);
    if (effectiveScope === 'todos') return true;
    if (effectiveScope === 'inativos') return hist;
    if (hist) return false;
    if (effectiveScope === 'ativos') return true;
    return evaluateContractStatus(c).nivel === effectiveScope;
  });

  const sorted = [...listForReport].sort((a, b) => {
    const aHist = isHistorical(a);
    const bHist = isHistorical(b);
    if (aHist !== bHist) return aHist ? 1 : -1;
    if (Boolean(a.prazo_indeterminado) !== Boolean(b.prazo_indeterminado)) {
      return a.prazo_indeterminado ? 1 : -1;
    }
    return a.data_fim.localeCompare(b.data_fim);
  });

  let verdeCount = 0;
  let amareloCount = 0;
  let vermelhoCount = 0;
  let valorAtivoTotal = 0;

  const activeBasis =
    effectiveScope === 'inativos' ? [] : sorted.filter((c) => !isHistorical(c));
  activeBasis.forEach((c) => {
    valorAtivoTotal += c.valor || 0;
    const exp = evaluateContractStatus(c);
    if (exp.nivel === 'verde') verdeCount++;
    else if (exp.nivel === 'amarelo') amareloCount++;
    else vermelhoCount++;
  });

  let kpis: PdfReportKpi[];
  let topicTitle: string;
  let tableTitle: string;
  let autoSummary: string;

  if (effectiveScope === 'inativos') {
    const renovadosCount = sorted.filter((c) => supersededIds.has(c.id)).length;
    const encerradosCount = sorted.length - renovadosCount;
    const valorHistTotal = sorted.reduce((acc, c) => acc + (c.valor || 0), 0);

    kpis = [
      {
        label: 'Inativos / Encerrados',
        value: formatNumberBR(sorted.length),
        detail: `${contratos.length} total na unidade`,
      },
      {
        label: 'Renovados (Histórico)',
        value: formatNumberBR(renovadosCount),
        detail: 'Substituídos por renovação',
      },
      {
        label: 'Distratados / Encerrados',
        value: formatNumberBR(encerradosCount),
        detail: 'Baixa administrativa',
      },
      {
        label: 'Valor Mensal Referência',
        value: formatCurrencyBR(valorHistTotal),
        detail: 'Soma dos contratos exibidos',
      },
    ];
    topicTitle = 'Contratos e Vigências — Inativos';
    tableTitle = 'Relação de Contratos Inativos / Encerrados (Histórico)';
    autoSummary = `Recorte filtrado: ${scopeLabel}. Exibe exclusivamente ${sorted.length} contrato(s) inativo(s)/histórico(s) (${renovadosCount} renovado(s) e ${encerradosCount} distratado(s)/encerrado(s)), com referência histórica de ${formatCurrencyBR(
      valorHistTotal
    )}/mês. Os ${activeContracts.length} contrato(s) ativo(s) não fazem parte desta impressão.`;
  } else if (
    effectiveScope === 'verde' ||
    effectiveScope === 'amarelo' ||
    effectiveScope === 'vermelho'
  ) {
    kpis = [
      {
        label: 'Contratos no Filtro',
        value: formatNumberBR(sorted.length),
        detail: `Recorte: ${scopeLabel}`,
      },
      {
        label: 'Valor Mensal do Recorte',
        value: formatCurrencyBR(valorAtivoTotal),
        detail: `${activeContracts.length} ativo(s) no total`,
      },
      {
        label: 'Atenção (11 a 20 dias)',
        value: formatNumberBR(amareloCount),
        detail: 'Marcador amarelo',
      },
      {
        label: 'Crítico / Verificar Aditivo',
        value: formatNumberBR(vermelhoCount),
        detail: 'Ate 10 dias ou vencido',
      },
    ];
    topicTitle = `Contratos e Vigências — ${scopeLabel}`;
    tableTitle = `Relação de Contratos (${scopeLabel})`;
    autoSummary = `Recorte filtrado: ${scopeLabel}. Exibe exclusivamente ${sorted.length} contrato(s) ativo(s) neste marcador, somando ${formatCurrencyBR(
      valorAtivoTotal
    )}/mês.`;
  } else if (effectiveScope === 'ativos') {
    kpis = [
      {
        label: 'Contratos Ativos',
        value: formatNumberBR(activeBasis.length),
        detail: 'Inclui ativos vencidos',
      },
      {
        label: 'Valor Mensal Vigente',
        value: formatCurrencyBR(valorAtivoTotal),
        detail: `${verdeCount} regular(es) (verde)`,
      },
      {
        label: 'Atenção (11 a 20 dias)',
        value: formatNumberBR(amareloCount),
        detail: 'Marcador amarelo',
      },
      {
        label: 'Crítico / Verificar Aditivo',
        value: formatNumberBR(vermelhoCount),
        detail: 'Ate 10 dias ou vencido',
      },
    ];
    topicTitle = 'Contratos e Vigências — Ativos';
    tableTitle = 'Relação de Contratos Ativos (inclui vencidos não encerrados)';
    autoSummary = `Recorte filtrado: ${scopeLabel}. Exibe exclusivamente ${activeBasis.length} contrato(s) ativo(s) somando ${formatCurrencyBR(
      valorAtivoTotal
    )}/mês (${verdeCount} verde/indeterminado, ${amareloCount} amarelo entre 11 e 20 dias e ${vermelhoCount} vermelho em até 10 dias ou vencido). Os ${historicalContracts.length} registro(s) inativo(s)/encerrado(s) não foram incluídos neste PDF.`;
  } else {
    kpis = [
      {
        label: 'Contratos Ativos',
        value: formatNumberBR(activeBasis.length),
        detail: `${sorted.length} registro(s) (${historicalContracts.length} inativos)`,
      },
      {
        label: 'Valor Mensal Vigente',
        value: formatCurrencyBR(valorAtivoTotal),
        detail: `${verdeCount} regular(es) (verde)`,
      },
      {
        label: 'Atenção (11 a 20 dias)',
        value: formatNumberBR(amareloCount),
        detail: 'Marcador amarelo',
      },
      {
        label: 'Crítico / Verificar Aditivo',
        value: formatNumberBR(vermelhoCount),
        detail: 'Ate 10 dias ou vencido',
      },
    ];
    topicTitle = 'Contratos e Vigências — Todos';
    tableTitle = 'Relação Completa de Contratos (Ativos e Inativos / Histórico)';
    autoSummary = `Recorte filtrado: ${scopeLabel}. Relatório consolidado com ${activeBasis.length} contrato(s) ativo(s) somando ${formatCurrencyBR(
      valorAtivoTotal
    )}/mês (${verdeCount} verde/indeterminado, ${amareloCount} amarelo entre 11 e 20 dias e ${vermelhoCount} vermelho em até 10 dias ou vencido), além de ${historicalContracts.length} registro(s) inativo(s)/histórico(s) (renovados, distratados ou substituídos).`;
  }

  const tableHeaders = [
    'Nº / Nome Fantasia',
    'CNPJ',
    'Valor (R$)',
    'Vigência',
    'Marcador / Situação',
    'Vínculo Contrato Mãe',
  ];

  const tableRows = sorted.map((c) => {
    const isSuperseded = supersededIds.has(c.id);
    const isClosed = isClosedHistoricalContract(c);
    const exp = evaluateContractStatus(c);
    const markerText = isSuperseded
      ? 'Histórico (Renovado)'
      : isClosed
      ? exp.rotulo
      : `${
          exp.nivel === 'verde'
            ? 'Verde'
            : exp.nivel === 'amarelo'
            ? 'Amarelo'
            : 'Vermelho'
        } · ${exp.rotulo}`;

    const motherRef = c.contrato_mae_id
      ? `Renovação #${c.ordem_renovacao} · Mãe: ${
          c.contrato_mae_rotulo || c.contrato_mae_id
        }`
      : 'Contrato Mãe (1º Original)';

    const displayName = c.numero_contrato
      ? `${c.numero_contrato} · ${c.nome_fantasia}`
      : c.nome_fantasia;

    const vigenciaText = c.prazo_indeterminado
      ? `Desde ${formatDateBR(c.data_inicio)} (Indet.)`
      : `${formatDateBR(c.data_inicio)} a ${formatDateBR(c.data_fim)}`;

    return [
      displayName,
      c.cnpj,
      c.valor > 0 ? formatCurrencyBR(c.valor) : 'Por demanda',
      vigenciaText,
      markerText,
      motherRef,
    ];
  });

  return {
    topicId: 'contratos',
    topicTitle,
    unidadeNome,
    gestoraNome,
    municipio,
    filters,
    sazonalidades,
    kpis,
    autoSummary,
    managementAnalysis:
      'Classificação automática de vigência: Verde (> 20 dias ou Prazo Indeterminado), Amarelo (11 a 20 dias antes do término) e Vermelho (até 10 dias ou vencido). Contratos distratados, substituídos ou renovados ficam preservados no histórico.',
    tableTitle,
    tableHeaders,
    tableRows,
    chartContainerEl: null,
    fileNameSuffix: effectiveScope,
  };
}

export async function generateContractsPdfReport(params: {
  unidadeNome: string;
  gestoraNome: string;
  municipio: string;
  contratos: ContratoUnidade[];
  filters?: FilterState;
  sazonalidades?: Sazonalidade[];
  includeRenewedHistory?: boolean;
  scopeMode?: ContractPdfScope;
}): Promise<void> {
  const payload = buildContractsPdfPayload({
    unidadeNome: params.unidadeNome,
    gestoraNome: params.gestoraNome,
    municipio: params.municipio,
    contratos: params.contratos,
    filters: params.filters ?? {
      ano: 'todos',
      semestre: 'todos',
      mes: 'todos',
      dia: 'todos',
      sazonalidade_id: 'todas',
    },
    sazonalidades: params.sazonalidades ?? [],
    includeRenewedHistory: params.includeRenewedHistory ?? true,
    scopeMode: params.scopeMode,
  });
  await generateDashboardPdfReport(payload);
}
