import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ReimbursementRequest } from '../types/dashboard';
import { formatCurrencyBR } from './reimbursementFormat';

const SHORT_MONTHS_PT = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
];

export function formatShortDateReimbursement(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  if (!m) return isoDate || '—';
  const yy = m[1].slice(2);
  const mon = SHORT_MONTHS_PT[Number(m[2]) - 1] || m[2];
  return `${m[3]}/${mon}/${yy}`;
}

function safePdf(val: string | number | null | undefined): string {
  return String(val ?? '')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/\u00a0/g, ' ');
}

function getLastTableY(doc: jsPDF, fallback: number): number {
  const maybe = doc as unknown as { lastAutoTable?: { finalY?: number } };
  return maybe.lastAutoTable?.finalY ?? fallback;
}

export function generateReimbursementPdf(req: ReimbursementRequest): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let y = 14;

  // --- CABEÇALHO EM 3 BLOCOS (Fiel ao modelo da planilha) ---
  const leftW = 54;
  const rightW = 30;
  const gap = 3;
  const centerW = contentWidth - leftW - rightW - gap * 2;
  const headerH = 22;

  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.35);

  // Caixa esquerda: Instituição destinatária (ex.: Instituto Santa Clara)
  doc.roundedRect(marginX, y, leftW, headerH, 3, 3, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  const instLines = doc.splitTextToSize(safePdf(req.destinatario_instituicao), leftW - 6);
  const instStartY = y + headerH / 2 - ((instLines.length - 1) * 4) / 2 + 1;
  doc.text(instLines, marginX + leftW / 2, instStartY, { align: 'center' });

  // Caixa central: SOLICITAÇÃO DE REEMBOLSO
  const centerX = marginX + leftW + gap;
  doc.roundedRect(centerX, y, centerW, headerH, 3, 3, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('SOLICITAÇÃO DE REEMBOLSO', centerX + centerW / 2, y + 10.5, {
    align: 'center',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(safePdf(req.unit_nome), centerX + centerW / 2, y + 16.5, {
    align: 'center',
  });

  // Caixa direita: Nº 001
  const rightX = centerX + centerW + gap;
  doc.rect(rightX, y + 1.5, rightW, headerH - 3, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(`Nº ${safePdf(req.numero_formatado)}`, rightX + rightW / 2, y + headerH / 2 + 1.5, {
    align: 'center',
  });

  y += headerH + 5;

  // --- BLOCO DE IDENTIFICAÇÃO E DADOS BANCÁRIOS ---
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      fontSize: 8.5,
      cellPadding: { top: 2.2, right: 2.5, bottom: 2.2, left: 2.5 },
      lineColor: [30, 41, 59],
      lineWidth: 0.25,
      textColor: [15, 23, 42],
      valign: 'middle',
    },
    body: [
      [
        { content: 'Solicitante', styles: { fontStyle: 'normal', cellWidth: 26 } },
        {
          content: safePdf(req.solicitante),
          colSpan: 3,
          styles: { fontStyle: 'bold', halign: 'center' },
        },
        { content: 'Data emissão', styles: { fontStyle: 'normal', cellWidth: 28, halign: 'center' } },
        {
          content: safePdf(formatShortDateReimbursement(req.data_emissao)),
          styles: { fontStyle: 'bold', halign: 'center', cellWidth: 28 },
        },
      ],
      [
        { content: 'Cargo', styles: { fontStyle: 'normal' } },
        {
          content: safePdf(req.cargo || '—'),
          colSpan: 2,
          styles: { fontStyle: 'bold', halign: 'center' },
        },
        { content: 'TELEFONE:', styles: { fontStyle: 'bold', halign: 'left' } },
        {
          content: safePdf(req.telefone || '—'),
          colSpan: 2,
          styles: { fontStyle: 'bold', halign: 'left' },
        },
      ],
      [
        { content: 'Banco', styles: { fontStyle: 'normal' } },
        { content: safePdf(req.banco || '—'), styles: { fontStyle: 'bold', halign: 'center' } },
        { content: 'Agência', styles: { fontStyle: 'normal', halign: 'center' } },
        { content: safePdf(req.agencia || '—'), styles: { fontStyle: 'bold', halign: 'center' } },
        { content: 'Nº Conta Corrente', styles: { fontStyle: 'normal', halign: 'center' } },
        {
          content: safePdf(req.conta_corrente || '—'),
          styles: { fontStyle: 'bold', halign: 'center' },
        },
      ],
      [
        { content: 'CPF/CNPJ', styles: { fontStyle: 'normal' } },
        {
          content: safePdf(req.cpf_cnpj || '—'),
          colSpan: 5,
          styles: { fontStyle: 'bold', halign: 'left' },
        },
      ],
      [
        { content: 'Finalidade:', styles: { fontStyle: 'normal' } },
        {
          content: safePdf(req.finalidade || '—'),
          colSpan: 5,
          styles: { fontStyle: 'bold', halign: 'left' },
        },
      ],
    ],
  });

  y = getLastTableY(doc, y + 42) + 6;

  // --- TABELA DESCRIÇÃO ITENS / SERVIÇO ---
  const itemRows = req.itens.map((item) => [
    { content: String(item.qtde), styles: { halign: 'center' as const } },
    { content: safePdf(item.doc), styles: { halign: 'center' as const } },
    { content: safePdf(item.descricao), styles: { halign: 'left' as const } },
    {
      content:
        item.valor_unit !== null && item.valor_unit !== undefined
          ? formatCurrencyBR(item.valor_unit)
          : '',
      styles: { halign: 'right' as const },
    },
    {
      content: formatCurrencyBR(item.valor_total),
      styles: { halign: 'right' as const },
    },
  ]);

  if (itemRows.length === 0) {
    itemRows.push([
      { content: '—', styles: { halign: 'center' as const } },
      { content: '—', styles: { halign: 'center' as const } },
      { content: 'Nenhum item lançado', styles: { halign: 'left' as const } },
      { content: '', styles: { halign: 'right' as const } },
      { content: formatCurrencyBR(0), styles: { halign: 'right' as const } },
    ]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      fontSize: 8.5,
      cellPadding: { top: 2.2, right: 2.5, bottom: 2.2, left: 2.5 },
      lineColor: [30, 41, 59],
      lineWidth: 0.25,
      textColor: [15, 23, 42],
      valign: 'middle',
    },
    head: [
      [
        {
          content: 'DESCRIÇÃO ITENS / SERVIÇO',
          colSpan: 5,
          styles: {
            halign: 'center',
            fontStyle: 'bold',
            fillColor: [255, 255, 255],
            textColor: [15, 23, 42],
            fontSize: 9.5,
          },
        },
      ],
      [
        { content: 'QTDE', styles: { halign: 'center', fontStyle: 'bold', cellWidth: 16, fillColor: [248, 250, 252], textColor: [15, 23, 42] } },
        { content: 'DOC', styles: { halign: 'center', fontStyle: 'bold', cellWidth: 18, fillColor: [248, 250, 252], textColor: [15, 23, 42] } },
        { content: 'DESCRIÇÃO', styles: { halign: 'center', fontStyle: 'bold', fillColor: [248, 250, 252], textColor: [15, 23, 42] } },
        { content: 'VALOR UNIT', styles: { halign: 'center', fontStyle: 'bold', cellWidth: 28, fillColor: [248, 250, 252], textColor: [15, 23, 42] } },
        { content: 'VALOR TOTAL', styles: { halign: 'center', fontStyle: 'bold', cellWidth: 32, fillColor: [248, 250, 252], textColor: [15, 23, 42] } },
      ],
    ],
    body: [
      ...itemRows,
      [
        { content: '', colSpan: 3 },
        { content: 'R$  -', styles: { halign: 'right', fontStyle: 'bold' } },
        {
          content: formatCurrencyBR(req.subtotal),
          styles: { halign: 'right', fontStyle: 'bold' },
        },
      ],
      [
        {
          content: 'DESCONTO',
          colSpan: 4,
          styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 96, 158] },
        },
        {
          content: req.desconto > 0 ? formatCurrencyBR(req.desconto) : 'R$  -',
          styles: { halign: 'right', fontStyle: 'bold' },
        },
      ],
      [
        {
          content: 'VALOR TOTAL DESPESAS',
          colSpan: 4,
          styles: {
            halign: 'right',
            fontStyle: 'bold',
            fillColor: [190, 196, 204],
            textColor: [15, 23, 42],
          },
        },
        {
          content: formatCurrencyBR(req.valor_total_despesas),
          styles: {
            halign: 'right',
            fontStyle: 'bold',
            fillColor: [190, 196, 204],
            textColor: [15, 23, 42],
          },
        },
      ],
    ],
  });

  y = getLastTableY(doc, y + 60) + 8;

  // --- COMPROVANTES ARQUIVADOS NO GOOGLE DRIVE ---
  if (req.drive_folder_url || req.drive_receipts.length > 0) {
    if (y > 245) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(0, 96, 158);
    doc.text('COMPROVANTES ARQUIVADOS NO GOOGLE DRIVE', marginX, y);
    y += 4.5;

    if (req.drive_folder_url) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);
      doc.text('Pasta completa:', marginX, y);
      doc.setTextColor(0, 96, 158);
      doc.textWithLink(req.drive_folder_url, marginX + 24, y, {
        url: req.drive_folder_url,
      });
      y += 5;
    }

    if (req.drive_receipts.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        theme: 'striped',
        styles: { fontSize: 7.5, cellPadding: 1.8, textColor: [30, 41, 59] },
        headStyles: { fillColor: [0, 96, 158], textColor: [255, 255, 255] },
        head: [['Doc', 'Arquivo no Google Drive', 'Referência', 'Link']],
        body: req.drive_receipts.map((r) => [
          safePdf(r.doc_tipo || '—'),
          safePdf(r.file_name),
          safePdf(r.descricao_item || '—'),
          safePdf(r.web_view_link),
        ]),
      });
      y = getLastTableY(doc, y + 20) + 8;
    }
  }

  if (req.observacoes && req.observacoes.trim()) {
    if (y > 255) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Observações:', marginX, y);
    y += 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    const obsLines = doc.splitTextToSize(safePdf(req.observacoes), contentWidth);
    doc.text(obsLines, marginX, y);
    y += obsLines.length * 4 + 6;
  }

  // --- ASSINATURAS ---
  if (y > 258) {
    doc.addPage();
    y = 26;
  } else {
    y = Math.max(y + 10, 250);
  }
  const sigW = (contentWidth - 16) / 2;
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.3);
  doc.line(marginX, y, marginX + sigW, y);
  doc.line(marginX + sigW + 16, y, marginX + contentWidth, y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(30, 41, 59);
  doc.text(safePdf(req.solicitante), marginX + sigW / 2, y + 4.5, { align: 'center' });
  doc.text(safePdf(req.destinatario_instituicao), marginX + sigW + 16 + sigW / 2, y + 4.5, {
    align: 'center',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Solicitante', marginX + sigW / 2, y + 8.5, { align: 'center' });
  doc.text('Aprovação / Financeiro', marginX + sigW + 16 + sigW / 2, y + 8.5, { align: 'center' });

  const slug = safePdf(req.destinatario_instituicao)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32);
  doc.save(`solicitacao_reembolso_${req.numero_formatado}_${slug || 'unidade'}.pdf`);
}
