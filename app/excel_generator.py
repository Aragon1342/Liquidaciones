"""Generador de archivo Excel (.xlsx) con formato contable clasico."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

from .calculations import Liquidacion, ResumenLiquidacion

CURRENCY_FMT = '_-"Q"* #,##0.00_-;\\-"Q"* #,##0.00_-;_-"Q"* "-"??_-;_-@_-'
DATE_FMT = "dd/mm/yyyy"
INT_FMT = "0"


def _parse_date_obj(iso_date: str):
    if not iso_date:
        return None
    return datetime.strptime(iso_date, "%Y-%m-%d").date()


def generar_excel(
    liquidacion: Liquidacion,
    resumen: ResumenLiquidacion,
    output_path: Path,
) -> Path:
    """Genera el archivo .xlsx en formato contable clasico (carta vertical) con formulas reales."""
    wb = Workbook()
    ws = wb.active

    safe_sheet = "".join(
        ch for ch in f"Liq {liquidacion.periodo}" if ch not in r"[]:*?/\\"
    ).strip()
    ws.title = (safe_sheet or "Liquidacion")[:31]
    ws.views.sheetView[0].showGridLines = True

    font_name = "Arial"
    black = "000000"
    inner_gray = "808080"
    header_fill = PatternFill("solid", fgColor="F2F2F2")
    white_fill = PatternFill("solid", fgColor="FFFFFF")

    thin_gray = Side(style="thin", color=inner_gray)
    thin_black = Side(style="thin", color=black)
    med_black = Side(style="medium", color=black)
    double_black = Side(style="double", color=black)

    # Fila 2: Titulo de empresa
    ws.row_dimensions[1].height = 8
    ws.merge_cells("B2:J2")
    ws.row_dimensions[2].height = 22
    title_cell = ws["B2"]
    title_cell.value = liquidacion.empresa.upper()
    title_cell.font = Font(name=font_name, size=12, bold=True, color=black)
    title_cell.alignment = Alignment(horizontal="center", vertical="center")
    for col_idx in range(2, 11):
        c = ws.cell(row=2, column=col_idx)
        c.fill = white_fill
        c.border = Border(bottom=med_black)

    # Fila 3: Periodo y bloque FORMA DE PAGO
    ws.row_dimensions[3].height = 20
    ws.merge_cells("B3:D3")
    period_cell = ws["B3"]
    period_cell.value = liquidacion.periodo
    period_cell.font = Font(name=font_name, size=10, bold=True, color=black)
    period_cell.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    for col_idx in range(2, 5):
        c = ws.cell(row=3, column=col_idx)
        c.fill = white_fill
        c.border = Border(
            left=med_black if col_idx == 2 else None,
            right=med_black if col_idx == 4 else None,
            top=med_black,
            bottom=med_black,
        )

    ws.merge_cells("E3:J3")
    fp_cell = ws["E3"]
    fp_cell.value = "FORMA DE PAGO"
    fp_cell.font = Font(name=font_name, size=10, bold=True, color=black)
    fp_cell.alignment = Alignment(horizontal="center", vertical="center")
    for col_idx in range(5, 11):
        c = ws.cell(row=3, column=col_idx)
        c.fill = white_fill
        c.border = Border(
            left=med_black if col_idx == 5 else None,
            right=med_black if col_idx == 10 else None,
            top=med_black,
            bottom=med_black,
        )

    # Fila 4: Encabezados de columnas
    headers = [
        ("B", "Recibo"),
        ("C", "Fecha"),
        ("D", "Nombre del Cliente"),
        ("E", "Documentos Cancelados"),
        ("F", "MONTO"),
        ("G", "Deposito / Cheque / Efectivo"),
        ("H", "Dest."),
        ("I", "Cheque o Deposito Num."),
        ("J", "Fecha Cob. / Deposito"),
    ]
    header_row = 4
    ws.row_dimensions[header_row].height = 26
    for col_letter, label in headers:
        cell = ws[f"{col_letter}{header_row}"]
        cell.value = label
        cell.font = Font(name=font_name, size=10, bold=True, color=black)
        cell.fill = header_fill
        cell.border = Border(
            left=med_black, right=med_black, top=med_black, bottom=med_black
        )
        cell.alignment = Alignment(
            horizontal="center", vertical="center", wrap_text=True
        )

    # Filas de datos desde fila 5
    first_data_row = 5
    current_row = first_data_row

    for recibo in liquidacion.recibos:
        start_row = current_row
        fecha_cobro_dt = _parse_date_obj(recibo.fecha_cobro)

        for p_idx, pago in enumerate(recibo.pagos):
            ws.row_dimensions[current_row].height = 18

            if p_idx == 0:
                c_rec = ws[f"B{current_row}"]
                c_rec.value = recibo.correlativo
                c_rec.number_format = INT_FMT
                c_rec.alignment = Alignment(horizontal="center", vertical="center")

                c_fec = ws[f"C{current_row}"]
                c_fec.value = fecha_cobro_dt
                c_fec.number_format = DATE_FMT
                c_fec.alignment = Alignment(horizontal="center", vertical="center")

                c_cli = ws[f"D{current_row}"]
                c_cli.value = recibo.cliente
                c_cli.alignment = Alignment(
                    horizontal="left", vertical="center", wrap_text=True
                )

                c_doc = ws[f"E{current_row}"]
                c_doc.value = recibo.documentos
                c_doc.alignment = Alignment(
                    horizontal="center", vertical="center", wrap_text=True
                )

            c_mon = ws[f"F{current_row}"]
            c_mon.value = float(pago.monto)
            c_mon.number_format = CURRENCY_FMT
            c_mon.alignment = Alignment(horizontal="right", vertical="center")

            c_for = ws[f"G{current_row}"]
            if pago.forma_pago != "Efectivo" and pago.banco:
                c_for.value = f"{pago.forma_pago} {pago.banco}"
            else:
                c_for.value = pago.forma_pago
            c_for.alignment = Alignment(horizontal="center", vertical="center")

            c_des = ws[f"H{current_row}"]
            c_des.value = pago.destino or ""
            c_des.alignment = Alignment(horizontal="center", vertical="center")

            c_num = ws[f"I{current_row}"]
            if pago.numero_documento:
                c_num.value = int(pago.numero_documento)
                c_num.number_format = INT_FMT
            else:
                c_num.value = ""
            c_num.alignment = Alignment(horizontal="center", vertical="center")

            c_fdep = ws[f"J{current_row}"]
            fdep_dt = _parse_date_obj(pago.fecha_deposito)
            c_fdep.value = fdep_dt if fdep_dt else ""
            if fdep_dt:
                c_fdep.number_format = DATE_FMT
            c_fdep.alignment = Alignment(horizontal="center", vertical="center")

            for col_idx in range(2, 11):
                c = ws.cell(row=current_row, column=col_idx)
                c.font = Font(name=font_name, size=9.5, color=black)
                c.fill = white_fill
                c.border = Border(
                    left=med_black if col_idx == 2 else thin_gray,
                    right=med_black if col_idx == 10 else thin_gray,
                    top=thin_gray,
                    bottom=thin_gray,
                )

            current_row += 1

        end_row = current_row - 1
        if end_row > start_row:
            for col_letter in ("B", "C", "D", "E"):
                ws.merge_cells(f"{col_letter}{start_row}:{col_letter}{end_row}")

    last_data_row = current_row - 1

    # Fila de total
    total_row = last_data_row + 1
    ws.row_dimensions[total_row].height = 20
    ws.merge_cells(f"B{total_row}:E{total_row}")
    lbl_total = ws[f"B{total_row}"]
    lbl_total.value = "TOTAL"
    lbl_total.font = Font(name=font_name, size=10, bold=True, color=black)
    lbl_total.alignment = Alignment(horizontal="right", vertical="center")

    val_total = ws[f"F{total_row}"]
    val_total.value = f"=SUM(F{first_data_row}:F{last_data_row})"
    val_total.number_format = CURRENCY_FMT
    val_total.font = Font(name=font_name, size=10, bold=True, color=black)
    val_total.alignment = Alignment(horizontal="right", vertical="center")

    for col_idx in range(2, 11):
        c = ws.cell(row=total_row, column=col_idx)
        c.fill = white_fill
        c.border = Border(
            left=med_black if col_idx == 2 else (thin_gray if col_idx == 6 else None),
            right=med_black if col_idx == 10 else (thin_gray if col_idx == 6 else None),
            top=thin_black,
            bottom=double_black if col_idx == 6 else med_black,
        )

    # Bloque de resumen financiero (sin encabezado oscuro ni firmas)
    summary_start = total_row + 2
    pct_ratio = liquidacion.porcentaje_comision / Decimal("100")
    pct_label = f"{liquidacion.porcentaje_comision.normalize()}%"

    com_row = summary_start
    ef_row = summary_start + 1
    dep_row = summary_start + 2

    summary_rows = [
        (
            com_row,
            f"Comision ({pct_label})",
            f"=ROUND(F{total_row}*{pct_ratio}, 2)",
            False,
        ),
        (
            ef_row,
            "Efectivo recibido",
            f'=SUMIF(G{first_data_row}:G{last_data_row},"Efectivo",F{first_data_row}:F{last_data_row})',
            False,
        ),
        (
            dep_row,
            "Total a depositar",
            f"=IF(F{ef_row}>=F{com_row}, F{ef_row}-F{com_row}, 0)",
            True,
        ),
    ]

    if not resumen.efectivo_cubre_comision:
        pend_row = summary_start + 3
        summary_rows.append(
            (
                pend_row,
                "Saldo comision pendiente",
                f"=IF(F{ef_row}<F{com_row}, F{com_row}-F{ef_row}, 0)",
                True,
            )
        )

    first_sum_row = summary_rows[0][0]
    last_sum_row = summary_rows[-1][0]

    for row_num, label, formula, is_highlight in summary_rows:
        ws.row_dimensions[row_num].height = 20
        ws.merge_cells(f"D{row_num}:E{row_num}")
        lbl_cell = ws[f"D{row_num}"]
        lbl_cell.value = label
        lbl_cell.font = Font(
            name=font_name, size=10, bold=is_highlight, color=black
        )
        lbl_cell.alignment = Alignment(horizontal="left", vertical="center", indent=1)

        ws.merge_cells(f"F{row_num}:G{row_num}")
        val_cell = ws[f"F{row_num}"]
        val_cell.value = formula
        val_cell.number_format = CURRENCY_FMT
        val_cell.font = Font(
            name=font_name, size=10, bold=is_highlight, color=black
        )
        val_cell.alignment = Alignment(horizontal="right", vertical="center")

        top_side = med_black if row_num == first_sum_row else thin_gray
        if row_num == last_sum_row:
            bot_side = double_black
        elif is_highlight:
            bot_side = thin_black
        else:
            bot_side = thin_gray

        for col_idx in range(4, 8):
            c = ws.cell(row=row_num, column=col_idx)
            c.fill = header_fill if is_highlight else white_fill
            c.border = Border(
                left=med_black if col_idx == 4 else (thin_gray if col_idx == 6 else None),
                right=med_black if col_idx == 7 else (thin_gray if col_idx == 5 else None),
                top=top_side,
                bottom=bot_side,
            )

    # Seccion de boletas de deposito y cuadre de efectivo (solo si hay boletas)
    if liquidacion.boletas_deposito:
        bol_title_row = last_sum_row + 2
        ws.row_dimensions[bol_title_row].height = 20
        ws.merge_cells(f"B{bol_title_row}:J{bol_title_row}")
        bt_cell = ws[f"B{bol_title_row}"]
        bt_cell.value = "BOLETAS DE DEPOSITO - CUADRE DE EFECTIVO"
        bt_cell.font = Font(name=font_name, size=10, bold=True, color=black)
        bt_cell.alignment = Alignment(horizontal="center", vertical="center")
        for col_idx in range(2, 11):
            c = ws.cell(row=bol_title_row, column=col_idx)
            c.fill = white_fill
            c.border = Border(
                left=med_black if col_idx == 2 else None,
                right=med_black if col_idx == 10 else None,
                top=med_black,
                bottom=med_black,
            )

        bol_hdr_row = bol_title_row + 1
        ws.row_dimensions[bol_hdr_row].height = 22
        ws.merge_cells(f"D{bol_hdr_row}:E{bol_hdr_row}")
        ws.merge_cells(f"I{bol_hdr_row}:J{bol_hdr_row}")
        bol_headers = [
            ("B", "Cant."),
            ("C", "Fecha"),
            ("D", "Banco / Cuenta"),
            ("F", "Monto"),
            ("G", "Saldo"),
            ("H", "Dest."),
            ("I", "Correlativo / Boleta(s)"),
        ]
        for col_letter, label in bol_headers:
            hc = ws[f"{col_letter}{bol_hdr_row}"]
            hc.value = label
            hc.font = Font(name=font_name, size=9.5, bold=True, color=black)
            hc.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        for col_idx in range(2, 11):
            c = ws.cell(row=bol_hdr_row, column=col_idx)
            c.fill = header_fill
            is_left_grp = col_idx in (2, 3, 4, 6, 7, 8, 9)
            is_right_grp = col_idx in (2, 3, 5, 6, 7, 8, 10)
            c.border = Border(
                left=med_black if col_idx == 2 else (med_black if is_left_grp else None),
                right=med_black if col_idx == 10 else (med_black if is_right_grp else None),
                top=med_black,
                bottom=med_black,
            )

        first_bol_row = bol_hdr_row + 1
        cur_bol_row = first_bol_row
        for boleta in liquidacion.boletas_deposito:
            ws.row_dimensions[cur_bol_row].height = 18
            ws.merge_cells(f"D{cur_bol_row}:E{cur_bol_row}")
            ws.merge_cells(f"I{cur_bol_row}:J{cur_bol_row}")

            c_cant = ws[f"B{cur_bol_row}"]
            c_cant.value = boleta.cantidad_boletas
            c_cant.number_format = INT_FMT
            c_cant.alignment = Alignment(horizontal="center", vertical="center")

            c_bfec = ws[f"C{cur_bol_row}"]
            c_bfec.value = _parse_date_obj(boleta.fecha_deposito)
            c_bfec.number_format = DATE_FMT
            c_bfec.alignment = Alignment(horizontal="center", vertical="center")

            c_banco = ws[f"D{cur_bol_row}"]
            c_banco.value = boleta.banco_cuenta
            c_banco.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)

            c_bmonto = ws[f"F{cur_bol_row}"]
            c_bmonto.value = float(boleta.monto)
            c_bmonto.number_format = CURRENCY_FMT
            c_bmonto.alignment = Alignment(horizontal="right", vertical="center")

            c_bsaldo = ws[f"G{cur_bol_row}"]
            if cur_bol_row == first_bol_row:
                c_bsaldo.value = f"=F{dep_row}-F{cur_bol_row}"
            else:
                c_bsaldo.value = f"=G{cur_bol_row - 1}-F{cur_bol_row}"
            c_bsaldo.number_format = CURRENCY_FMT
            c_bsaldo.alignment = Alignment(horizontal="right", vertical="center")

            c_bdest = ws[f"H{cur_bol_row}"]
            c_bdest.value = boleta.destino or ""
            c_bdest.alignment = Alignment(horizontal="center", vertical="center")

            c_bcorr = ws[f"I{cur_bol_row}"]
            c_bcorr.value = boleta.correlativo
            c_bcorr.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

            for col_idx in range(2, 11):
                c = ws.cell(row=cur_bol_row, column=col_idx)
                c.font = Font(name=font_name, size=9.5, color=black)
                c.fill = white_fill
                c.border = Border(
                    left=med_black if col_idx == 2 else (thin_gray if col_idx not in (5, 10) else None),
                    right=med_black if col_idx == 10 else (thin_gray if col_idx not in (4, 9) else None),
                    top=thin_gray,
                    bottom=thin_gray,
                )

            cur_bol_row += 1

        last_bol_row = cur_bol_row - 1
        bol_total_row = last_bol_row + 1
        ws.row_dimensions[bol_total_row].height = 20
        ws.merge_cells(f"C{bol_total_row}:E{bol_total_row}")
        ws.merge_cells(f"H{bol_total_row}:J{bol_total_row}")

        c_tcant = ws[f"B{bol_total_row}"]
        c_tcant.value = f"=SUM(B{first_bol_row}:B{last_bol_row})"
        c_tcant.number_format = INT_FMT
        c_tcant.font = Font(name=font_name, size=9.5, bold=True, color=black)
        c_tcant.alignment = Alignment(horizontal="center", vertical="center")

        c_tlbl = ws[f"C{bol_total_row}"]
        c_tlbl.value = "TOTAL DEPOSITADO / CUADRE"
        c_tlbl.font = Font(name=font_name, size=9.5, bold=True, color=black)
        c_tlbl.alignment = Alignment(horizontal="right", vertical="center")

        c_tmonto = ws[f"F{bol_total_row}"]
        c_tmonto.value = f"=SUM(F{first_bol_row}:F{last_bol_row})"
        c_tmonto.number_format = CURRENCY_FMT
        c_tmonto.font = Font(name=font_name, size=9.5, bold=True, color=black)
        c_tmonto.alignment = Alignment(horizontal="right", vertical="center")

        c_tsaldo = ws[f"G{bol_total_row}"]
        c_tsaldo.value = f"=F{dep_row}-F{bol_total_row}"
        c_tsaldo.number_format = CURRENCY_FMT
        c_tsaldo.font = Font(name=font_name, size=9.5, bold=True, color=black)
        c_tsaldo.alignment = Alignment(horizontal="right", vertical="center")

        c_testado = ws[f"H{bol_total_row}"]
        c_testado.value = (
            f'=IF(ROUND(G{bol_total_row},2)=0,"CUADRADO",'
            f'IF(G{bol_total_row}>0,"FALTA DEPOSITAR","EXCEDENTE"))'
        )
        c_testado.font = Font(name=font_name, size=9.5, bold=True, color=black)
        c_testado.alignment = Alignment(horizontal="center", vertical="center")

        for col_idx in range(2, 11):
            c = ws.cell(row=bol_total_row, column=col_idx)
            c.fill = header_fill
            c.border = Border(
                left=med_black if col_idx == 2 else (thin_gray if col_idx in (3, 6, 7, 8) else None),
                right=med_black if col_idx == 10 else (thin_gray if col_idx in (2, 5, 6, 7) else None),
                top=thin_black,
                bottom=double_black,
            )

    # Anchos proporcionados para Carta vertical
    col_widths = {
        "A": 2.5,
        "B": 7,
        "C": 11,
        "D": 24,
        "E": 18,
        "F": 15,
        "G": 18,
        "H": 6.5,
        "I": 14,
        "J": 11,
    }
    for col_letter, width in col_widths.items():
        ws.column_dimensions[col_letter].width = width

    # Configuracion de pagina: Carta vertical, encabezados repetidos en cada hoja
    ws.page_setup.orientation = ws.ORIENTATION_PORTRAIT
    ws.page_setup.paperSize = ws.PAPERSIZE_LETTER
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = "1:4"
    ws.page_margins.left = 0.35
    ws.page_margins.right = 0.35
    ws.page_margins.top = 0.4
    ws.page_margins.bottom = 0.4

    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(output_path)
    return output_path
