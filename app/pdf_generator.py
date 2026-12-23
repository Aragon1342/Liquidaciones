"""Generador de archivo PDF contable clasico en tamano Carta vertical multipagina."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    KeepTogether,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from .calculations import Liquidacion, ResumenLiquidacion

BLACK = colors.black
BORDER_GRAY = colors.HexColor("#808080")
HEADER_BG = colors.HexColor("#F2F2F2")
FOOTER_GRAY = colors.HexColor("#555555")


def _fmt_q(value: Decimal) -> str:
    if value < Decimal("0.00"):
        return f"-Q {abs(value):,.2f}"
    return f"Q {value:,.2f}"


def _fmt_date(iso_date: str) -> str:
    if not iso_date:
        return ""
    return datetime.strptime(iso_date, "%Y-%m-%d").strftime("%d/%m/%Y")


class _NumberedCanvas(canvas.Canvas):
    """Canvas que imprime fecha de generacion y 'Pagina X de Y' en cada hoja Carta."""

    def __init__(self, *args, **kwargs):
        self._gen_stamp = kwargs.pop("gen_stamp", "")
        super().__init__(*args, **kwargs)
        self._saved_page_states = []

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        total_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self._draw_footer(total_pages)
            super().showPage()
        super().save()

    def _draw_footer(self, total_pages: int):
        page_width, _ = letter
        self.saveState()
        self.setFont("Helvetica", 7.5)
        self.setFillColor(FOOTER_GRAY)
        y = 0.28 * inch
        self.drawString(0.35 * inch, y, f"Generado: {self._gen_stamp}")
        self.drawRightString(
            page_width - 0.35 * inch,
            y,
            f"Pagina {self._pageNumber} de {total_pages}",
        )
        self.restoreState()


def generar_pdf(
    liquidacion: Liquidacion,
    resumen: ResumenLiquidacion,
    output_path: Path,
) -> Path:
    """Genera un PDF en formato Carta vertical (8.5 x 11 in) con paginacion automatica y sin firmas."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    gen_stamp = datetime.now().strftime("%d/%m/%Y %H:%M")

    doc = SimpleDocTemplate(
        str(output_path),
        pagesize=letter,
        leftMargin=0.35 * inch,
        rightMargin=0.35 * inch,
        topMargin=0.40 * inch,
        bottomMargin=0.50 * inch,
        title=f"Liquidacion - {liquidacion.empresa}",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "ClassicTitle",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=12,
        leading=15,
        textColor=BLACK,
        alignment=1,
    )
    group_left = ParagraphStyle(
        "GroupLeft",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=8.5,
        leading=10.5,
        textColor=BLACK,
        alignment=0,
    )
    group_center = ParagraphStyle(
        "GroupCenter",
        parent=group_left,
        alignment=1,
    )
    hdr_style = ParagraphStyle(
        "ClassicHdr",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=7.5,
        leading=9.2,
        textColor=BLACK,
        alignment=1,
    )
    cell_left = ParagraphStyle(
        "ClassicCellLeft",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8,
        leading=10,
        textColor=BLACK,
        alignment=0,
    )
    cell_center = ParagraphStyle(
        "ClassicCellCenter",
        parent=cell_left,
        alignment=1,
    )
    cell_right = ParagraphStyle(
        "ClassicCellRight",
        parent=cell_left,
        alignment=2,
    )
    bold_left = ParagraphStyle(
        "ClassicBoldLeft",
        parent=cell_left,
        fontName="Helvetica-Bold",
        fontSize=8.5,
    )
    bold_right = ParagraphStyle(
        "ClassicBoldRight",
        parent=cell_right,
        fontName="Helvetica-Bold",
        fontSize=8.5,
    )

    elements = []

    # Encabezado superior clasico
    title_table = Table(
        [[Paragraph(escape(liquidacion.empresa.upper()), title_style)]],
        colWidths=[7.80 * inch],
    )
    title_table.setStyle(
        TableStyle(
            [
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LINEBELOW", (0, 0), (-1, 0), 1.0, BLACK),
            ]
        )
    )
    elements.append(title_table)
    elements.append(Spacer(1, 0.08 * inch))

    # Anchos exactos: suman 7.80 pulgadas (ancho util de Carta vertical)
    col_widths = [
        0.48 * inch,  # Recibo
        0.68 * inch,  # Fecha
        1.62 * inch,  # Nombre del Cliente
        1.22 * inch,  # Documentos Cancelados
        0.95 * inch,  # MONTO
        0.90 * inch,  # Forma de Pago
        0.40 * inch,  # Dest.
        0.87 * inch,  # Cheque / Dep. Num.
        0.68 * inch,  # Fecha Dep.
    ]

    # Fila 0: Grupo (Periodo / FORMA DE PAGO)
    # Fila 1: Nombres de columna
    table_data = [
        [
            Paragraph(f"Periodo: {escape(liquidacion.periodo)}", group_left),
            "",
            "",
            "",
            Paragraph("FORMA DE PAGO", group_center),
            "",
            "",
            "",
            "",
        ],
        [
            Paragraph("Recibo", hdr_style),
            Paragraph("Fecha", hdr_style),
            Paragraph("Nombre del Cliente", hdr_style),
            Paragraph("Documentos Cancelados", hdr_style),
            Paragraph("MONTO", hdr_style),
            Paragraph("Forma de Pago", hdr_style),
            Paragraph("Dest.", hdr_style),
            Paragraph("Cheque / Dep. Num.", hdr_style),
            Paragraph("Fecha Dep.", hdr_style),
        ],
    ]

    table_style_cmds = [
        # Fila de grupo
        ("SPAN", (0, 0), (3, 0)),
        ("SPAN", (4, 0), (8, 0)),
        ("BACKGROUND", (0, 0), (-1, 0), colors.white),
        ("BOX", (0, 0), (3, 0), 1.0, BLACK),
        ("BOX", (4, 0), (8, 0), 1.0, BLACK),
        # Fila de encabezados de columna
        ("BACKGROUND", (0, 1), (-1, 1), HEADER_BG),
        ("GRID", (0, 1), (-1, 1), 0.8, BLACK),
        # Estilos generales
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, 1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
    ]

    row_cursor = 2
    for recibo in liquidacion.recibos:
        start_row = row_cursor

        for p_idx, pago in enumerate(recibo.pagos):
            row = [
                Paragraph(str(recibo.correlativo), cell_center) if p_idx == 0 else "",
                Paragraph(_fmt_date(recibo.fecha_cobro), cell_center)
                if p_idx == 0
                else "",
                Paragraph(escape(recibo.cliente), cell_left) if p_idx == 0 else "",
                Paragraph(escape(recibo.documentos), cell_center) if p_idx == 0 else "",
                Paragraph(_fmt_q(pago.monto), cell_right),
                Paragraph(
                    escape(
                        f"{pago.forma_pago} {pago.banco}"
                        if pago.forma_pago != "Efectivo" and pago.banco
                        else pago.forma_pago
                    ),
                    cell_center,
                ),
                Paragraph(escape(pago.destino or ""), cell_center),
                Paragraph(escape(pago.numero_documento or ""), cell_center),
                Paragraph(_fmt_date(pago.fecha_deposito), cell_center),
            ]
            table_data.append(row)
            row_cursor += 1

        end_row = row_cursor - 1
        if end_row > start_row:
            for col_i in range(4):
                table_style_cmds.append(
                    ("SPAN", (col_i, start_row), (col_i, end_row))
                )
            # Evitar partir un recibo con pagos divididos entre dos paginas Carta
            table_style_cmds.append(
                ("NOSPLIT", (0, start_row), (-1, end_row))
            )

    last_data_row = row_cursor - 1
    if last_data_row >= 2:
        table_style_cmds.extend(
            [
                ("INNERGRID", (0, 2), (-1, last_data_row), 0.4, BORDER_GRAY),
                ("LINEBEFORE", (0, 2), (0, last_data_row), 1.0, BLACK),
                ("LINEAFTER", (-1, 2), (-1, last_data_row), 1.0, BLACK),
                ("TOPPADDING", (0, 2), (-1, last_data_row), 3),
                ("BOTTOMPADDING", (0, 2), (-1, last_data_row), 3),
            ]
        )

    # Fila total de la tabla principal
    total_row_idx = row_cursor
    table_data.append(
        [
            Paragraph("TOTAL", bold_right),
            "",
            "",
            "",
            Paragraph(_fmt_q(resumen.total_montos), bold_right),
            "",
            "",
            "",
            "",
        ]
    )
    table_style_cmds.extend(
        [
            ("SPAN", (0, total_row_idx), (3, total_row_idx)),
            ("SPAN", (5, total_row_idx), (8, total_row_idx)),
            ("BACKGROUND", (0, total_row_idx), (-1, total_row_idx), colors.white),
            ("LINEABOVE", (0, total_row_idx), (-1, total_row_idx), 1.0, BLACK),
            ("LINEBELOW", (0, total_row_idx), (-1, total_row_idx), 1.5, BLACK),
            ("LINEBEFORE", (0, total_row_idx), (0, total_row_idx), 1.0, BLACK),
            ("LINEAFTER", (-1, total_row_idx), (-1, total_row_idx), 1.0, BLACK),
            ("LINEBEFORE", (4, total_row_idx), (4, total_row_idx), 0.4, BORDER_GRAY),
            ("LINEAFTER", (4, total_row_idx), (4, total_row_idx), 0.4, BORDER_GRAY),
            ("TOPPADDING", (0, total_row_idx), (-1, total_row_idx), 4),
            ("BOTTOMPADDING", (0, total_row_idx), (-1, total_row_idx), 4),
        ]
    )

    main_table = Table(table_data, colWidths=col_widths, repeatRows=2)
    main_table.setStyle(TableStyle(table_style_cmds))
    elements.append(main_table)

    # Resumen financiero compacto alineado a la derecha, sin banner oscuro ni firmas
    pct_label = f"{resumen.porcentaje_comision.normalize()}%"
    summary_rows = [
        [
            Paragraph(f"Comision ({pct_label})", cell_left),
            Paragraph(_fmt_q(resumen.comision), cell_right),
        ],
        [
            Paragraph("Efectivo recibido", cell_left),
            Paragraph(_fmt_q(resumen.total_efectivo), cell_right),
        ],
        [
            Paragraph("Total a depositar", bold_left),
            Paragraph(_fmt_q(resumen.total_a_depositar), bold_right),
        ],
    ]

    highlight_rows = [2]
    if not resumen.efectivo_cubre_comision:
        summary_rows.append(
            [
                Paragraph("Saldo comision pendiente", bold_left),
                Paragraph(_fmt_q(resumen.saldo_comision_pendiente), bold_right),
            ]
        )
        highlight_rows.append(3)

    summary_table = Table(
        summary_rows,
        colWidths=[2.85 * inch, 1.35 * inch],
        hAlign="RIGHT",
    )
    summary_style = [
        ("BOX", (0, 0), (-1, -1), 1.0, BLACK),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, BORDER_GRAY),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ]
    for r_idx in highlight_rows:
        summary_style.append(("BACKGROUND", (0, r_idx), (-1, r_idx), HEADER_BG))
        summary_style.append(("LINEABOVE", (0, r_idx), (-1, r_idx), 0.8, BLACK))
    summary_style.append(("LINEBELOW", (0, len(summary_rows) - 1), (-1, len(summary_rows) - 1), 1.2, BLACK))

    summary_table.setStyle(TableStyle(summary_style))
    elements.append(KeepTogether([Spacer(1, 0.16 * inch), summary_table]))

    # Seccion de boletas de deposito y cuadre de efectivo (solo si hay boletas)
    if liquidacion.boletas_deposito:
        bol_col_widths = [
            0.45 * inch,  # Cant.
            0.68 * inch,  # Fecha
            1.65 * inch,  # Banco / Cuenta
            2.07 * inch,  # Correlativo / Boleta(s)
            0.45 * inch,  # Dest.
            1.25 * inch,  # Monto
            1.25 * inch,  # Saldo
        ]
        bol_data = [
            [
                Paragraph("BOLETAS DE DEPOSITO - CUADRE DE EFECTIVO", group_center),
                "",
                "",
                "",
                "",
                "",
                "",
            ],
            [
                Paragraph("Cant.", hdr_style),
                Paragraph("Fecha", hdr_style),
                Paragraph("Banco / Cuenta", hdr_style),
                Paragraph("Correlativo / Boleta(s)", hdr_style),
                Paragraph("Dest.", hdr_style),
                Paragraph("Monto", hdr_style),
                Paragraph("Saldo", hdr_style),
            ],
        ]
        bol_style = [
            ("SPAN", (0, 0), (6, 0)),
            ("BOX", (0, 0), (6, 0), 1.0, BLACK),
            ("BACKGROUND", (0, 0), (-1, 0), colors.white),
            ("BACKGROUND", (0, 1), (-1, 1), HEADER_BG),
            ("GRID", (0, 1), (-1, 1), 0.8, BLACK),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, 1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, 1), 4),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ]

        acumulado = Decimal("0.00")
        b_cursor = 2
        for boleta in liquidacion.boletas_deposito:
            acumulado += boleta.monto
            running_saldo = resumen.total_a_depositar - acumulado
            bol_data.append(
                [
                    Paragraph(str(boleta.cantidad_boletas), cell_center),
                    Paragraph(_fmt_date(boleta.fecha_deposito), cell_center),
                    Paragraph(escape(boleta.banco_cuenta), cell_left),
                    Paragraph(escape(boleta.correlativo), cell_center),
                    Paragraph(escape(boleta.destino or ""), cell_center),
                    Paragraph(_fmt_q(boleta.monto), cell_right),
                    Paragraph(_fmt_q(running_saldo), cell_right),
                ]
            )
            b_cursor += 1

        last_bol_data_row = b_cursor - 1
        bol_style.extend(
            [
                ("INNERGRID", (0, 2), (-1, last_bol_data_row), 0.4, BORDER_GRAY),
                ("LINEBEFORE", (0, 2), (0, last_bol_data_row), 1.0, BLACK),
                ("LINEAFTER", (-1, 2), (-1, last_bol_data_row), 1.0, BLACK),
                ("TOPPADDING", (0, 2), (-1, last_bol_data_row), 3),
                ("BOTTOMPADDING", (0, 2), (-1, last_bol_data_row), 3),
            ]
        )

        estado_map = {
            "cuadrado": "CUADRADO",
            "faltante": "FALTA DEPOSITAR",
            "excedente": "EXCEDENTE",
        }
        estado_texto = estado_map.get(resumen.estado_cuadre, "CUADRADO")
        bol_tot_idx = b_cursor
        bol_data.append(
            [
                Paragraph(str(resumen.total_boletas_count), bold_right),
                Paragraph(f"TOTAL DEPOSITADO ({estado_texto})", bold_right),
                "",
                "",
                "",
                Paragraph(_fmt_q(resumen.total_depositado_boletas), bold_right),
                Paragraph(_fmt_q(resumen.diferencia_cuadre), bold_right),
            ]
        )
        bol_style.extend(
            [
                ("SPAN", (1, bol_tot_idx), (4, bol_tot_idx)),
                ("BACKGROUND", (0, bol_tot_idx), (-1, bol_tot_idx), HEADER_BG),
                ("LINEABOVE", (0, bol_tot_idx), (-1, bol_tot_idx), 1.0, BLACK),
                ("LINEBELOW", (0, bol_tot_idx), (-1, bol_tot_idx), 1.5, BLACK),
                ("LINEBEFORE", (0, bol_tot_idx), (0, bol_tot_idx), 1.0, BLACK),
                ("LINEAFTER", (-1, bol_tot_idx), (-1, bol_tot_idx), 1.0, BLACK),
                ("INNERGRID", (0, bol_tot_idx), (-1, bol_tot_idx), 0.4, BORDER_GRAY),
                ("TOPPADDING", (0, bol_tot_idx), (-1, bol_tot_idx), 4),
                ("BOTTOMPADDING", (0, bol_tot_idx), (-1, bol_tot_idx), 4),
            ]
        )

        bol_table = Table(bol_data, colWidths=bol_col_widths, repeatRows=2)
        bol_table.setStyle(TableStyle(bol_style))
        elements.append(Spacer(1, 0.16 * inch))
        elements.append(bol_table)

    def make_canvas(*args, **kwargs):
        return _NumberedCanvas(*args, gen_stamp=gen_stamp, **kwargs)

    doc.build(elements, canvasmaker=make_canvas)
    return output_path
