import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  DatasetProfile,
  GeneratedReport,
  ModelEvaluationResult,
  ReproducibilityStep,
} from '../types/analytics';

export function exportReportAsPDF(params: {
  report: GeneratedReport;
  profile: DatasetProfile;
  mlResult?: ModelEvaluationResult | null;
  reproducibilityLog: ReproducibilityStep[];
}) {
  const { report, profile, mlResult, reproducibilityLog } = params;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 44;
  const maxWidth = pageWidth - margin * 2;
  let y = 52;

  const ensureSpace = (needed: number) => {
    if (y + needed > doc.internal.pageSize.getHeight() - 56) {
      doc.addPage();
      y = 52;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(29, 78, 216);
  doc.text('MERIDIAN ANALYTICAL REPORT', margin, y);
  y += 22;

  doc.setFontSize(20);
  doc.setTextColor(15, 23, 42);
  const titleLines = doc.splitTextToSize(report.title, maxWidth);
  doc.text(titleLines, margin, y);
  y += titleLines.length * 24 + 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${report.datasetName}  ·  ${profile.rowCount.toLocaleString()} rows × ${profile.columnCount} columns  ·  Quality ${profile.quality.overallScore}/100  ·  ${new Date(report.generatedAt).toLocaleDateString()}`,
    margin,
    y
  );
  y += 18;

  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 22;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('1. Executive Summary', margin, y);
  y += 16;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(51, 65, 85);
  const execLines = doc.splitTextToSize(report.executiveSummary, maxWidth);
  doc.text(execLines, margin, y);
  y += execLines.length * 15 + 18;

  ensureSpace(120);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Key Analytical Findings', margin, y);
  y += 12;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Finding', 'Metric', 'Analytical Detail']],
    body: report.keyFindings.map((f) => [f.heading, f.metric, f.detail]),
    styles: { fontSize: 9.5, cellPadding: 7, textColor: [30, 41, 59] },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 130, fontStyle: 'bold' },
      1: { cellWidth: 100, textColor: [29, 78, 216], fontStyle: 'bold' },
    },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 24;

  const numericCols = profile.columns.filter((c) => c.type === 'numeric');
  if (numericCols.length > 0) {
    ensureSpace(140);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('3. Descriptive Statistics Profile', margin, y);
    y += 12;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Column', 'Mean', 'Median', 'Std Dev', 'Min', 'Max', 'Outliers']],
      body: numericCols.map((c) => [
        c.name,
        c.mean?.toLocaleString() ?? '—',
        c.median?.toLocaleString() ?? '—',
        c.stdDev?.toLocaleString() ?? '—',
        c.min?.toLocaleString() ?? '—',
        c.max?.toLocaleString() ?? '—',
        String(c.outlierCount ?? 0),
      ]),
      styles: { fontSize: 8.5, cellPadding: 5 },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 24;
  }

  ensureSpace(110);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('4. Data Quality & Statistical Observations', margin, y);
  y += 16;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(51, 65, 85);
  const dqLines = doc.splitTextToSize(report.dataQualityAssessment, maxWidth);
  doc.text(dqLines, margin, y);
  y += dqLines.length * 14 + 12;

  for (const obs of report.statisticalObservations) {
    ensureSpace(28);
    const lines = doc.splitTextToSize(`•  ${obs}`, maxWidth - 10);
    doc.text(lines, margin + 6, y);
    y += lines.length * 14 + 4;
  }
  y += 14;

  if (mlResult) {
    ensureSpace(100);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('5. Machine Learning Model Evaluation', margin, y);
    y += 16;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(51, 65, 85);
    const mlIntro = doc.splitTextToSize(
      `${mlResult.algorithmLabel} (${mlResult.task}) — ${mlResult.summaryExplanation}`,
      maxWidth
    );
    doc.text(mlIntro, margin, y);
    y += mlIntro.length * 14 + 10;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Metric', 'Value']],
      body: Object.entries(mlResult.metrics).map(([k, v]) => [k, String(v)]),
      styles: { fontSize: 9, cellPadding: 5 },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 24;
  }

  ensureSpace(120);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(`${mlResult ? '6' : '5'}. Strategic Recommendations`, margin, y);
  y += 12;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Priority', 'Recommended Action', 'Analytical Rationale']],
    body: report.strategicRecommendations.map((r) => [r.priority, r.action, r.rationale]),
    styles: { fontSize: 9.5, cellPadding: 6 },
    headStyles: { fillColor: [29, 78, 216], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 64, fontStyle: 'bold' } },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20;

  if (reproducibilityLog.length > 0) {
    ensureSpace(100);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Appendix: Reproducibility Audit Log', margin, y);
    y += 10;
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Timestamp', 'Stage', 'Operation', 'Outcome']],
      body: reproducibilityLog.slice(0, 12).map((step) => [
        new Date(step.timestamp).toLocaleTimeString(),
        step.category,
        step.action,
        step.resultSummary,
      ]),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42] },
    });
  }

  const safeSlug = report.datasetName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40);
  doc.save(`${safeSlug}_analysis_report.pdf`);
}

export function downloadChartContainerAsPNG(container: HTMLElement | null, filename: string) {
  if (!container) return;
  const svg = container.querySelector('svg');
  if (!svg) return;

  const serializer = new XMLSerializer();
  const rect = svg.getBoundingClientRect();
  const width = Math.max(640, Math.round(rect.width * 2));
  const height = Math.max(360, Math.round(rect.height * 2));

  const cloned = svg.cloneNode(true) as SVGSVGElement;
  cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  cloned.setAttribute('width', String(width));
  cloned.setAttribute('height', String(height));

  const svgStr = serializer.serializeToString(cloned);
  const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = `${filename.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.png`;
      a.click();
    }
    URL.revokeObjectURL(url);
  };
  img.src = url;
}
