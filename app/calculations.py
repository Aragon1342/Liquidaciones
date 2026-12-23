"""Lógica de validación y cálculo exacto para liquidaciones."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

FORMAS_PAGO_VALIDAS = ("Efectivo", "Cheque", "Deposito", "Transferencia")
DESTINOS_VALIDOS = ("KM", "DG", "DJG")
BANCOS_VALIDOS = ("BI", "Banrural", "GYT")
DESTINOS_POR_FORMA = {
    "Cheque": ("KM", "SA"),
    "Deposito": ("KM", "DG", "DJG", "SA"),
    "Transferencia": ("KM", "DG", "DJG", "SA"),
}


def _normalize_banco(raw: str, field_name: str) -> str:
    cleaned = (raw or "").strip()
    mapping = {
        "bi": "BI",
        "banco bi": "BI",
        "banco industrial": "BI",
        "banrural": "Banrural",
        "banco banrural": "Banrural",
        "banrural s.a": "Banrural",
        "banrural s.a.": "Banrural",
        "gyt": "GYT",
        "g&t": "GYT",
        "banco gyt": "GYT",
        "g&t continental": "GYT",
    }
    key = cleaned.lower()
    if key not in mapping:
        raise ValueError(
            f"{field_name}: banco invalido '{raw}'. Opciones: BI, Banrural o GYT."
        )
    return mapping[key]

TWO_PLACES = Decimal("0.01")


def _round2(value: Decimal) -> Decimal:
    return value.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def _normalize_forma_pago(raw: str) -> str:
    cleaned = (raw or "").strip()
    mapping = {
        "efectivo": "Efectivo",
        "cheque": "Cheque",
        "deposito": "Deposito",
        "depósito": "Deposito",
        "transferencia": "Transferencia",
    }
    key = cleaned.lower()
    if key not in mapping:
        raise ValueError(
            f"Forma de pago invalida: '{raw}'. Opciones: Efectivo, Cheque, Deposito, Transferencia."
        )
    return mapping[key]


def _parse_date(raw: str, field_name: str, required: bool = True) -> str:
    """Acepta fechas en formato DD/MM/AAAA (principal) o AAAA-MM-DD (compatibilidad)."""
    cleaned = (raw or "").strip()
    if not cleaned:
        if required:
            raise ValueError(f"El campo '{field_name}' es obligatorio.")
        return ""
    for fmt in ("%d/%m/%Y", "%Y-%m-%d"):
        try:
            dt = datetime.strptime(cleaned, fmt)
            return dt.strftime("%Y-%m-%d")
        except ValueError:
            continue
    raise ValueError(
        f"Fecha invalida en '{field_name}': '{raw}'. Use formato DD/MM/AAAA."
    )


@dataclass
class Pago:
    monto: Decimal
    forma_pago: str
    banco: str = ""
    destino: str = ""
    numero_documento: str = ""
    fecha_deposito: str = ""


@dataclass
class Recibo:
    correlativo: int
    fecha_cobro: str
    cliente: str
    documentos: str
    pagos: list[Pago] = field(default_factory=list)


@dataclass
class BoletaDeposito:
    cantidad_boletas: int
    monto: Decimal
    banco_cuenta: str
    correlativo: str
    destino: str = ""
    fecha_deposito: str = ""


@dataclass
class ResumenLiquidacion:
    total_montos: Decimal
    porcentaje_comision: Decimal
    comision: Decimal
    total_efectivo: Decimal
    efectivo_cubre_comision: bool
    total_a_depositar: Decimal
    saldo_comision_pendiente: Decimal
    total_recibos: int
    total_pagos: int
    totales_por_forma: dict[str, Decimal]
    total_depositado_boletas: Decimal = Decimal("0.00")
    total_boletas_count: int = 0
    diferencia_cuadre: Decimal = Decimal("0.00")
    estado_cuadre: str = "cuadrado"

    def to_dict(self) -> dict[str, Any]:
        return {
            "total_montos": float(self.total_montos),
            "porcentaje_comision": float(self.porcentaje_comision),
            "comision": float(self.comision),
            "total_efectivo": float(self.total_efectivo),
            "efectivo_cubre_comision": self.efectivo_cubre_comision,
            "total_a_depositar": float(self.total_a_depositar),
            "saldo_comision_pendiente": float(self.saldo_comision_pendiente),
            "total_recibos": self.total_recibos,
            "total_pagos": self.total_pagos,
            "totales_por_forma": {
                k: float(v) for k, v in self.totales_por_forma.items()
            },
            "total_depositado_boletas": float(self.total_depositado_boletas),
            "total_boletas_count": self.total_boletas_count,
            "diferencia_cuadre": float(self.diferencia_cuadre),
            "estado_cuadre": self.estado_cuadre,
        }


@dataclass
class Liquidacion:
    empresa: str
    periodo: str
    porcentaje_comision: Decimal
    recibos: list[Recibo]
    boletas_deposito: list[BoletaDeposito] = field(default_factory=list)


def parse_liquidacion(payload: dict[str, Any]) -> Liquidacion:
    """Valida y convierte el JSON recibido en una estructura Liquidacion."""
    if not isinstance(payload, dict):
        raise ValueError("El cuerpo de la solicitud debe ser un objeto JSON.")

    empresa = str(payload.get("empresa") or "Liquidacion General").strip()
    if not empresa:
        empresa = "Liquidacion General"

    periodo = str(payload.get("periodo") or "").strip()
    if not periodo:
        periodo = datetime.now().strftime("%d/%m/%Y")

    raw_pct = payload.get("porcentaje_comision", 7)
    try:
        porcentaje_comision = Decimal(str(raw_pct))
    except InvalidOperation as exc:
        raise ValueError("El porcentaje de comision debe ser numerico.") from exc

    if porcentaje_comision < 0 or porcentaje_comision > 100:
        raise ValueError("El porcentaje de comision debe estar entre 0 y 100.")

    raw_recibos = payload.get("recibos")
    if not isinstance(raw_recibos, list) or len(raw_recibos) == 0:
        raise ValueError("Debe ingresar al menos un recibo antes de calcular.")

    recibos: list[Recibo] = []
    for idx, item in enumerate(raw_recibos, start=1):
        if not isinstance(item, dict):
            raise ValueError(f"Recibo #{idx} con formato invalido.")

        raw_corr = item.get("correlativo")
        try:
            correlativo = int(str(raw_corr).strip())
            if correlativo <= 0:
                raise ValueError
        except (ValueError, TypeError) as exc:
            raise ValueError(
                f"Recibo #{idx}: el correlativo debe ser un entero positivo."
            ) from exc

        fecha_cobro = _parse_date(
            str(item.get("fecha_cobro") or ""),
            f"Fecha de cobro (recibo {correlativo})",
            required=True,
        )

        cliente = str(item.get("cliente") or "").strip()
        if not cliente:
            raise ValueError(
                f"Recibo {correlativo}: el nombre del cliente es obligatorio."
            )

        documentos = str(item.get("documentos") or "").strip()
        if not documentos:
            raise ValueError(
                f"Recibo {correlativo}: los documentos cancelados son obligatorios."
            )

        raw_pagos = item.get("pagos")
        if not isinstance(raw_pagos, list) or len(raw_pagos) == 0:
            raise ValueError(
                f"Recibo {correlativo}: debe incluir al menos un pago."
            )

        pagos: list[Pago] = []
        for p_idx, p_item in enumerate(raw_pagos, start=1):
            if not isinstance(p_item, dict):
                raise ValueError(
                    f"Recibo {correlativo}, pago #{p_idx}: formato invalido."
                )

            raw_monto = str(p_item.get("monto") or "").replace(",", "").strip()
            try:
                monto = _round2(Decimal(raw_monto))
            except (InvalidOperation, TypeError) as exc:
                raise ValueError(
                    f"Recibo {correlativo}, pago #{p_idx}: monto invalido."
                ) from exc

            if monto <= 0:
                raise ValueError(
                    f"Recibo {correlativo}, pago #{p_idx}: el monto debe ser mayor a 0."
                )

            forma_pago = _normalize_forma_pago(str(p_item.get("forma_pago") or ""))

            if forma_pago == "Efectivo":
                banco = ""
                destino = ""
                numero_documento = ""
                fecha_deposito = ""
            else:
                banco = _normalize_banco(
                    str(p_item.get("banco") or ""),
                    f"Recibo {correlativo}, pago #{p_idx}",
                )
                destino = str(p_item.get("destino") or "").strip().upper()
                valid_destinos = DESTINOS_POR_FORMA[forma_pago]
                if destino not in valid_destinos:
                    opciones = ", ".join(valid_destinos)
                    raise ValueError(
                        f"Recibo {correlativo}, pago #{p_idx}: destino invalido para {forma_pago}. Use {opciones}."
                    )

                raw_num = str(p_item.get("numero_documento") or "").strip()
                if not raw_num or not raw_num.isdigit():
                    raise ValueError(
                        f"Recibo {correlativo}, pago #{p_idx}: el numero de cheque/deposito/transferencia debe ser un entero."
                    )
                numero_documento = raw_num

                fecha_deposito = _parse_date(
                    str(p_item.get("fecha_deposito") or ""),
                    f"Fecha de deposito (recibo {correlativo}, pago #{p_idx})",
                    required=True,
                )

            pagos.append(
                Pago(
                    monto=monto,
                    forma_pago=forma_pago,
                    banco=banco,
                    destino=destino,
                    numero_documento=numero_documento,
                    fecha_deposito=fecha_deposito,
                )
            )

        recibos.append(
            Recibo(
                correlativo=correlativo,
                fecha_cobro=fecha_cobro,
                cliente=cliente,
                documentos=documentos,
                pagos=pagos,
            )
        )

    raw_boletas = payload.get("boletas_deposito") or []
    if not isinstance(raw_boletas, list):
        raise ValueError("La lista de boletas de deposito debe ser un arreglo.")

    boletas_deposito: list[BoletaDeposito] = []
    for b_idx, b_item in enumerate(raw_boletas, start=1):
        if not isinstance(b_item, dict):
            raise ValueError(f"Boleta de deposito #{b_idx}: formato invalido.")

        raw_cant = b_item.get("cantidad_boletas", 1)
        try:
            cantidad_boletas = int(str(raw_cant).strip())
            if cantidad_boletas < 1:
                raise ValueError
        except (ValueError, TypeError) as exc:
            raise ValueError(
                f"Boleta de deposito #{b_idx}: la cantidad debe ser un entero mayor o igual a 1."
            ) from exc

        raw_b_monto = str(b_item.get("monto") or "").replace(",", "").strip()
        try:
            b_monto = _round2(Decimal(raw_b_monto))
        except (InvalidOperation, TypeError) as exc:
            raise ValueError(
                f"Boleta de deposito #{b_idx}: monto invalido."
            ) from exc

        if b_monto <= 0:
            raise ValueError(
                f"Boleta de deposito #{b_idx}: el monto debe ser mayor a 0."
            )

        banco_cuenta = _normalize_banco(
            str(b_item.get("banco_cuenta") or ""),
            f"Boleta de deposito #{b_idx}",
        )

        b_correlativo = str(b_item.get("correlativo") or "").strip()
        if not b_correlativo:
            raise ValueError(
                f"Boleta de deposito #{b_idx}: el correlativo o numero de boleta es obligatorio."
            )

        b_destino = str(b_item.get("destino") or "").strip().upper()
        if b_destino and b_destino not in DESTINOS_VALIDOS:
            raise ValueError(
                f"Boleta de deposito #{b_idx}: destino invalido. Use KM, DG, DJG o dejelo vacio."
            )

        b_fecha = _parse_date(
            str(b_item.get("fecha_deposito") or ""),
            f"Fecha de deposito (boleta #{b_idx})",
            required=True,
        )

        boletas_deposito.append(
            BoletaDeposito(
                cantidad_boletas=cantidad_boletas,
                monto=b_monto,
                banco_cuenta=banco_cuenta,
                correlativo=b_correlativo,
                destino=b_destino,
                fecha_deposito=b_fecha,
            )
        )

    return Liquidacion(
        empresa=empresa,
        periodo=periodo,
        porcentaje_comision=porcentaje_comision,
        recibos=recibos,
        boletas_deposito=boletas_deposito,
    )


def calcular_resumen(liquidacion: Liquidacion) -> ResumenLiquidacion:
    """Calcula totales, comision, efectivo, total a depositar y cuadre de boletas."""
    total_montos = Decimal("0.00")
    totales_por_forma: dict[str, Decimal] = {
        forma: Decimal("0.00") for forma in FORMAS_PAGO_VALIDAS
    }
    total_pagos = 0

    for recibo in liquidacion.recibos:
        for pago in recibo.pagos:
            total_montos += pago.monto
            totales_por_forma[pago.forma_pago] += pago.monto
            total_pagos += 1

    total_montos = _round2(total_montos)
    comision = _round2(
        total_montos * (liquidacion.porcentaje_comision / Decimal("100"))
    )
    total_efectivo = _round2(totales_por_forma["Efectivo"])

    if total_efectivo >= comision:
        efectivo_cubre_comision = True
        total_a_depositar = _round2(total_efectivo - comision)
        saldo_comision_pendiente = Decimal("0.00")
    else:
        efectivo_cubre_comision = False
        total_a_depositar = Decimal("0.00")
        saldo_comision_pendiente = _round2(comision - total_efectivo)

    total_depositado_boletas = _round2(
        sum((b.monto for b in liquidacion.boletas_deposito), Decimal("0.00"))
    )
    total_boletas_count = sum(b.cantidad_boletas for b in liquidacion.boletas_deposito)
    diferencia_cuadre = _round2(total_a_depositar - total_depositado_boletas)
    if diferencia_cuadre == Decimal("0.00"):
        estado_cuadre = "cuadrado"
    elif diferencia_cuadre > Decimal("0.00"):
        estado_cuadre = "faltante"
    else:
        estado_cuadre = "excedente"

    return ResumenLiquidacion(
        total_montos=total_montos,
        porcentaje_comision=liquidacion.porcentaje_comision,
        comision=comision,
        total_efectivo=total_efectivo,
        efectivo_cubre_comision=efectivo_cubre_comision,
        total_a_depositar=total_a_depositar,
        saldo_comision_pendiente=saldo_comision_pendiente,
        total_recibos=len(liquidacion.recibos),
        total_pagos=total_pagos,
        totales_por_forma={k: _round2(v) for k, v in totales_por_forma.items()},
        total_depositado_boletas=total_depositado_boletas,
        total_boletas_count=total_boletas_count,
        diferencia_cuadre=diferencia_cuadre,
        estado_cuadre=estado_cuadre,
    )
