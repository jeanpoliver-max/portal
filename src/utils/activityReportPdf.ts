import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ActivityReport,
  ActivityReportAttachment,
  FinancialExpense,
} from '../types/dashboard';
import {
  formatCompetenciaLabel,
  loadAttachmentPreviewDataUrl,
  REPORT_STATUS_LABELS,
} from '../services/activityReports';
import { formatTimestampSaoPaulo } from '../services/auditLogs';
import { formatCurrencyBR, formatDateBR, formatFileSizeBR } from '../utils/temporal';

const HEMERA_BLUE: [number, number, number] = [0, 96, 158]; // #00609e
const HEMERA_DARK: [number, number, number] = [0, 59, 102]; // #003b66
const TEXT_DARK: [number, number, number] = [15, 23, 42];
const TEXT_MUTED: [number, number, number] = [100, 116, 139];
const BORDER_LIGHT: [number, number, number] = [226, 232, 240];
const SURFACE_SOFT: [number, number, number] = [241, 245, 249];

function getLastTableY(doc: jsPDF, fallback: number): number {
  const maybe = doc as unknown as { lastAutoTable?: { finalY?: number } };
  return maybe.lastAutoTable?.finalY ?? fallback;
}

function safePdfText(val: string | number | null | undefined): string {
  return String(val ?? '')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/\u00a0/g, ' ');
}

function ensurePageSpace(doc: jsPDF, cursorY: number, needed: number): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (cursorY + needed > pageHeight - 18) {
    doc.addPage();
    return 18;
  }
  return cursorY;
}

function drawSectionHeading(doc: jsPDF, title: string, y: number): number {
  const safeY = ensurePageSpace(doc, y, 16);
  doc.setFillColor(...HEMERA_BLUE);
  doc.rect(14, safeY, 2.5, 5.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...TEXT_DARK);
  doc.text(safePdfText(title), 19, safeY + 4.3);
  return safeY + 9;
}

export async function generateActivityReportPdf(params: {
  report: ActivityReport;
  linkedExpenses: FinancialExpense[];
  preloadedThumbnails?: Record<string, string>;
}): Promise<void> {
  const { report, linkedExpenses } = params;
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - 28;
  const compLabel = formatCompetenciaLabel(report.competencia);
  const emissionDate = formatTimestampSaoPaulo(new Date().toISOString());

  // Header Banner
  doc.setFillColor(...HEMERA_BLUE);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setFillColor(...HEMERA_DARK);
  doc.rect(0, 31, pageWidth, 3, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('HEMERA GESTAO | PRESTACAO DE CONTAS E GOVERNANCA', 14, 10.5);

  doc.setFontSize(14);
  const titleLines = doc.splitTextToSize(safePdfText(report.titulo), contentWidth);
  doc.text(titleLines.slice(0, 2), 14, 18.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    safePdfText(
      `Unidade: ${report.unit_nome}  |  Competencia: ${compLabel}  |  Status: ${REPORT_STATUS_LABELS[report.status]}`
    ),
    14,
    27.8
  );

  // Identification strip
  let y = 41;
  doc.setFillColor(...SURFACE_SOFT);
  doc.setDrawColor(...BORDER_LIGHT);
  doc.roundedRect(14, y, contentWidth, 20, 2, 2, 'FD');

  doc.setFontSize(8);
  doc.setTextColor(...TEXT_MUTED);
  doc.setFont('helvetica', 'bold');
  doc.text('INSTITUICAO / GESTORA', 18, y + 5.5);
  doc.text('MUNICIPIO', 88, y + 5.5);
  doc.text('CONTRATO DE REFERENCIA', 140, y + 5.5);

  doc.setTextColor(...TEXT_DARK);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(safePdfText(report.gestora_nome || '-').slice(0, 42), 18, y + 10);
  doc.text(safePdfText(report.municipio || '-').slice(0, 30), 88, y + 10);
  doc.text(safePdfText(report.contrato_referencia || 'Nao informado').slice(0, 34), 140, y + 10);

  doc.setFontSize(8);
  doc.setTextColor(...TEXT_MUTED);
  doc.setFont('helvetica', 'bold');
  doc.text('RESPONSAVEL TECNICO', 18, y + 15);
  doc.text('DATA DE EMISSAO', 88, y + 15);
  doc.text('ENTREGA / ASSINATURA', 140, y + 15);

  doc.setTextColor(...TEXT_DARK);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(safePdfText(report.responsavel_tecnico || '-').slice(0, 42), 18, y + 18.8);
  doc.text(safePdfText(emissionDate), 88, y + 18.8);
  doc.text(
    safePdfText(
      report.delivered_at
        ? `${formatTimestampSaoPaulo(report.delivered_at)}`
        : 'Pendente de entrega'
    ),
    140,
    y + 18.8
  );

  y += 27;

  // 1. Executive Summary
  y = drawSectionHeading(doc, '1. Resumo Executivo do Periodo', y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...TEXT_DARK);
  const summaryText = safePdfText(
    report.resumo_executivo || 'Nenhum resumo executivo registrado para esta competencia.'
  );
  const summaryLines = doc.splitTextToSize(summaryText, contentWidth);
  for (const line of summaryLines) {
    y = ensurePageSpace(doc, y, 5.5);
    doc.text(line, 14, y);
    y += 4.6;
  }
  y += 4;

  // 2. Activities Table
  y = drawSectionHeading(doc, '2. Atividades Desenvolvidas', y);
  if (report.atividades.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Atividade', 'Descricao', 'Periodo', 'Responsavel', 'Status']],
      body: report.atividades.map((a) => [
        safePdfText(a.titulo),
        safePdfText(a.descricao || '-'),
        safePdfText(a.periodo || '-'),
        safePdfText(a.responsavel || '-'),
        safePdfText(a.status),
      ]),
      styles: { fontSize: 8, cellPadding: 2.5, textColor: TEXT_DARK, lineColor: BORDER_LIGHT },
      headStyles: { fillColor: HEMERA_BLUE, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 38, fontStyle: 'bold' },
        1: { cellWidth: 66 },
        2: { cellWidth: 24 },
        3: { cellWidth: 30 },
        4: { cellWidth: 24 },
      },
    });
    y = getLastTableY(doc, y) + 7;
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...TEXT_MUTED);
    doc.text('Nenhuma atividade detalhada foi cadastrada neste relatorio.', 14, y);
    y += 7;
  }

  // 3. Deliverables / Indicators
  y = drawSectionHeading(doc, '3. Indicadores e Entregas Realizadas', y);
  if (report.entregas.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Indicador / Entrega', 'Meta / Previsto', 'Realizado / Entregue', 'Observacao']],
      body: report.entregas.map((d) => [
        safePdfText(d.indicador),
        safePdfText(d.meta || '-'),
        safePdfText(d.entregue || '-'),
        safePdfText(d.observacao || '-'),
      ]),
      styles: { fontSize: 8, cellPadding: 2.5, textColor: TEXT_DARK, lineColor: BORDER_LIGHT },
      headStyles: { fillColor: HEMERA_BLUE, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });
    y = getLastTableY(doc, y) + 7;
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...TEXT_MUTED);
    doc.text('Nenhum indicador ou entrega adicional foi registrado.', 14, y);
    y += 7;
  }

  // 4. Financial Summary
  y = drawSectionHeading(doc, '4. Resumo Financeiro da Competencia', y);
  const linkedTotal = linkedExpenses.reduce((acc, e) => acc + Number(e.valor || 0), 0);
  const adHocTotal = report.attachments.reduce(
    (acc, a) => acc + Number(a.valor || 0),
    0
  );
  const totalExpenses = linkedTotal + adHocTotal;
  const repasse = typeof report.repasse_previsto === 'number' ? report.repasse_previsto : null;
  const saldo = repasse !== null ? repasse - totalExpenses : null;

  const kpiBoxW = (contentWidth - 9) / 4;
  y = ensurePageSpace(doc, y, 22);
  const finCards = [
    {
      label: 'Repasse / Previsto',
      value: repasse !== null ? formatCurrencyBR(repasse) : 'Nao informado',
    },
    { label: 'Despesas Vinculadas', value: formatCurrencyBR(linkedTotal) },
    { label: 'Comprovantes Avulsos', value: formatCurrencyBR(adHocTotal) },
    {
      label: 'Saldo do Periodo',
      value: saldo !== null ? formatCurrencyBR(saldo) : formatCurrencyBR(totalExpenses),
      sub: saldo !== null ? 'Repasse - Total despesas' : 'Total comprovado',
    },
  ];
  finCards.forEach((card, idx) => {
    const x = 14 + idx * (kpiBoxW + 3);
    doc.setFillColor(...SURFACE_SOFT);
    doc.setDrawColor(...BORDER_LIGHT);
    doc.roundedRect(x, y, kpiBoxW, 15, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...TEXT_MUTED);
    doc.text(safePdfText(card.label), x + 3, y + 4.8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...TEXT_DARK);
    doc.text(safePdfText(card.value), x + 3, y + 10.5);
    if (card.sub) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(...TEXT_MUTED);
      doc.text(safePdfText(card.sub), x + 3, y + 13.7);
    }
  });
  y += 20;

  if (linkedExpenses.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Data', 'Categoria', 'Fornecedor', 'Descricao', 'Status', 'Valor']],
      body: linkedExpenses.map((e) => [
        formatDateBR(e.data_lancamento),
        safePdfText(e.categoria),
        safePdfText(e.fornecedor),
        safePdfText(e.descricao),
        safePdfText(e.status),
        safePdfText(formatCurrencyBR(e.valor)),
      ]),
      styles: { fontSize: 7.5, cellPadding: 2.2, textColor: TEXT_DARK, lineColor: BORDER_LIGHT },
      headStyles: { fillColor: HEMERA_BLUE, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        5: { halign: 'right', fontStyle: 'bold' },
      },
    });
    y = getLastTableY(doc, y) + 7;
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...TEXT_MUTED);
    doc.text('Nenhuma despesa do modulo financeiro vinculada a este relatorio.', 14, y);
    y += 7;
  }

  // 5. Recommendations & Next Steps
  y = drawSectionHeading(doc, '5. Pendencias, Recomendacoes e Proximos Passos', y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...TEXT_DARK);
  const recText = safePdfText(
    report.recomendacoes || 'Sem pendencias criticas ou recomendacoes registradas.'
  );
  const recLines = doc.splitTextToSize(recText, contentWidth);
  for (const line of recLines) {
    y = ensurePageSpace(doc, y, 5.5);
    doc.text(line, 14, y);
    y += 4.6;
  }
  y += 5;

  // 6. Attachments Index
  y = drawSectionHeading(doc, '6. Indice de Anexos, Comprovantes e Evidencias', y);
  if (report.attachments.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Categoria', 'Descricao', 'Data', 'Arquivo', 'Tamanho', 'Valor']],
      body: report.attachments.map((att: ActivityReportAttachment) => [
        safePdfText(att.categoria),
        safePdfText(att.descricao),
        att.data ? formatDateBR(att.data) : '-',
        safePdfText(att.file_name),
        formatFileSizeBR(att.file_size),
        att.valor && att.valor > 0 ? safePdfText(formatCurrencyBR(att.valor)) : '-',
      ]),
      styles: { fontSize: 7.5, cellPadding: 2.2, textColor: TEXT_DARK, lineColor: BORDER_LIGHT },
      headStyles: { fillColor: HEMERA_BLUE, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        5: { halign: 'right' },
      },
    });
    y = getLastTableY(doc, y) + 7;

    // Embedded image thumbnails (JPG / PNG)
    const imageAtts = report.attachments.filter((a) => {
      const m = (a.file_type || '').toLowerCase();
      const n = a.file_name.toLowerCase();
      return (
        m === 'image/jpeg' ||
        m === 'image/png' ||
        n.endsWith('.jpg') ||
        n.endsWith('.jpeg') ||
        n.endsWith('.png')
      );
    });

    if (imageAtts.length > 0) {
      const thumbMap: Record<string, string> = { ...(params.preloadedThumbnails || {}) };
      for (const att of imageAtts) {
        if (!thumbMap[att.id]) {
          const loaded = await loadAttachmentPreviewDataUrl(report, att);
          if (loaded) thumbMap[att.id] = loaded;
        }
      }
      const loadedItems = imageAtts.filter((a) => Boolean(thumbMap[a.id]));
      if (loadedItems.length > 0) {
        y = drawSectionHeading(doc, '6.1 Miniaturas das Evidencias Fotograficas', y);
        const colW = (contentWidth - 6) / 2;
        const imgH = 44;
        for (let i = 0; i < loadedItems.length; i += 2) {
          y = ensurePageSpace(doc, y, imgH + 16);
          for (let j = 0; j < 2 && i + j < loadedItems.length; j += 1) {
            const att = loadedItems[i + j];
            const dataUrl = thumbMap[att.id];
            const x = 14 + j * (colW + 6);
            doc.setDrawColor(...BORDER_LIGHT);
            doc.roundedRect(x, y, colW, imgH + 10, 1.5, 1.5, 'S');
            try {
              const fmt = dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
              doc.addImage(dataUrl, fmt, x + 2, y + 2, colW - 4, imgH, undefined, 'FAST');
            } catch {
              // Skip unreadable image
            }
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.2);
            doc.setTextColor(...TEXT_MUTED);
            doc.text(
              safePdfText(`${att.categoria}: ${att.descricao}`).slice(0, 52),
              x + 2.5,
              y + imgH + 6.5
            );
          }
          y += imgH + 14;
        }
      }
    }
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...TEXT_MUTED);
    doc.text('Nenhum anexo complementar foi vinculado a este relatorio.', 14, y);
    y += 7;
  }

  // Signature block
  y = ensurePageSpace(doc, y + 8, 34);
  doc.setDrawColor(...BORDER_LIGHT);
  doc.line(14, y, pageWidth - 14, y);
  y += 16;

  doc.setDrawColor(...TEXT_DARK);
  doc.line(20, y, 92, y);
  doc.line(118, y, 190, y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...TEXT_DARK);
  doc.text(safePdfText(report.responsavel_tecnico || 'Responsavel Tecnico'), 56, y + 5, {
    align: 'center',
  });
  doc.text(
    safePdfText(report.delivered_by_nome || 'Recebimento / Contratante'),
    154,
    y + 5,
    { align: 'center' }
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...TEXT_MUTED);
  doc.text('Hemera Gestao - Responsavel pela Emissao', 56, y + 9.2, { align: 'center' });
  doc.text(
    safePdfText(
      report.delivered_at
        ? `Entregue em ${formatTimestampSaoPaulo(report.delivered_at)}`
        : `Emitido em ${emissionDate}`
    ),
    154,
    y + 9.2,
    { align: 'center' }
  );

  // Page Footers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...TEXT_MUTED);
    doc.text(
      safePdfText(`Hemera Gestao | ${report.unit_nome} | ${compLabel}`),
      14,
      doc.internal.pageSize.getHeight() - 8
    );
    doc.text(
      `Pagina ${p} de ${totalPages}`,
      pageWidth - 14,
      doc.internal.pageSize.getHeight() - 8,
      { align: 'right' }
    );
  }

  const fileSlug = `${report.unit_nome}_${report.competencia}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();

  doc.save(`relatorio_atividades_${fileSlug}.pdf`);
}
