(() => {
  "use strict";

  const LEGACY_STORAGE_KEY = "liquidaciones_draft_v1";
  const MONTHS_ES = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
  ];
  const MONTHS_SHORT_ES = [
    "Ene", "Feb", "Mar", "Abr", "May", "Jun",
    "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"
  ];
  const DESTINOS_POR_FORMA = {
    Cheque: ["KM", "SA"],
    Deposito: ["KM", "DG", "DJG", "SA"],
    Transferencia: ["KM", "DG", "DJG", "SA"],
  };

  const state = {
    recibos: [],
    boletas_deposito: [],
    editingIndex: -1,
    editingBoletaIndex: -1,
    boletaMode: "single",
    activeTab: "recibos",
    filterText: "",
    saveTimer: null,
    lastGenerated: null,
  };

  // Referencias DOM
  const elEmpresa = document.getElementById("empresa");
  const elPeriodo = document.getElementById("periodo");
  const elPorcentaje = document.getElementById("porcentaje");
  const elSaveStatus = document.getElementById("save-status");
  const elRamBadge = document.getElementById("ram-badge");
  const elBtnSample = document.getElementById("btn-sample");
  const elBtnClear = document.getElementById("btn-clear");

  const elForm = document.getElementById("recibo-form");
  const elFormTitle = document.getElementById("form-title");
  const elEditBadge = document.getElementById("editing-indicator");
  const elCorrelativo = document.getElementById("correlativo");
  const elFechaCobro = document.getElementById("fecha-cobro");
  const elCliente = document.getElementById("cliente");
  const elDocumentos = document.getElementById("documentos");
  const elPagosContainer = document.getElementById("pagos-container");
  const elBtnAddPago = document.getElementById("btn-add-pago");
  const elBtnSubmit = document.getElementById("btn-submit-recibo");
  const elBtnCancelEdit = document.getElementById("btn-cancel-edit");
  const elFormError = document.getElementById("form-error");

  const elSearchInput = document.getElementById("search-input");
  const elTbody = document.getElementById("recibos-tbody");
  const elCountBadge = document.getElementById("count-badge");
  const elSubtotalPreview = document.getElementById("subtotal-preview");
  const elBtnGenerar = document.getElementById("btn-generar");
  const elGenerateError = document.getElementById("generate-error");
  const elResultStrip = document.getElementById("result-strip");

  // Pestanas y vista de boletas de deposito
  const elTabButtons = document.querySelectorAll(".tab-btn[data-tab]");
  const elViewRecibos = document.getElementById("view-recibos");
  const elViewBoletas = document.getElementById("view-boletas");
  const elTabRecibosCount = document.getElementById("tab-recibos-count");
  const elTabBoletasCount = document.getElementById("tab-boletas-count");
  const elTabCuadrePill = document.getElementById("tab-cuadre-pill");

  const elBoletaForm = document.getElementById("boleta-form");
  const elBoletaModeSwitch = document.getElementById("boleta-mode-switch");
  const elBoletaModeBtns = document.querySelectorAll(".mode-btn[data-bmode]");
  const elBoletaSingleBlock = document.getElementById("boleta-single-block");
  const elBoletaBatchBlock = document.getElementById("boleta-batch-block");
  const elBoletaFormTitle = document.getElementById("boleta-form-title");
  const elBoletaEditBadge = document.getElementById("boleta-editing-indicator");
  const elBMonto = document.getElementById("b-monto");
  const elBBanco = document.getElementById("b-banco");
  const elBCorrelativo = document.getElementById("b-correlativo");
  const elBDestino = document.getElementById("b-destino");
  const elBFecha = document.getElementById("b-fecha");
  const elBtnFillSaldo = document.getElementById("btn-fill-saldo");
  const elBBatchStart = document.getElementById("b-batch-start");
  const elBBatchCount = document.getElementById("b-batch-count");
  const elBBatchBase = document.getElementById("b-batch-base");
  const elBtnApplyBase = document.getElementById("btn-apply-base");
  const elBBatchList = document.getElementById("b-batch-list");
  const elBBatchSummary = document.getElementById("b-batch-summary");
  const elBoletaFormError = document.getElementById("boleta-form-error");
  const elBtnSubmitBoleta = document.getElementById("btn-submit-boleta");
  const elBtnCancelBoletaEdit = document.getElementById("btn-cancel-boleta-edit");

  const elBoletasTbody = document.getElementById("boletas-tbody");
  const elBoletasCountBadge = document.getElementById("boletas-count-badge");
  const elBoletasSubtotalPreview = document.getElementById("boletas-subtotal-preview");
  const elCuadreStatusBadge = document.getElementById("cuadre-status-badge");
  const elCEfectivo = document.getElementById("c-efectivo");
  const elCComisionLabel = document.getElementById("c-comision-label");
  const elCComision = document.getElementById("c-comision");
  const elCMeta = document.getElementById("c-meta");
  const elCDepositado = document.getElementById("c-depositado");
  const elCDiffBox = document.getElementById("c-diff-box");
  const elCDiffLabel = document.getElementById("c-diff-label");
  const elCDiff = document.getElementById("c-diff");
  const elBtnGenerarB = document.getElementById("btn-generar-b");
  const elGenerateErrorB = document.getElementById("generate-error-b");
  const elResultStripB = document.getElementById("result-strip-b");

  // Calendario popover
  const elCalPopover = document.getElementById("calendar-popover");
  const elCalMonthLabel = document.getElementById("cal-month-label");
  const elCalGrid = document.getElementById("cal-grid");
  const elCalPrev = document.getElementById("cal-prev");
  const elCalNext = document.getElementById("cal-next");
  const elCalToday = document.getElementById("cal-today");

  const calState = {
    activeInput: null,
    viewYear: new Date().getFullYear(),
    viewMonth: new Date().getMonth(),
  };

  // --- Utilidades de fecha (DD/MM/AAAA) ---
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function todayDMY() {
    const d = new Date();
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
  }

  function getCurrentWeekPeriod(refDate = new Date()) {
    const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
    const offsetToMon = (d.getDay() + 6) % 7; // Lunes = 0 .. Domingo = 6
    const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - offsetToMon);
    const sat = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 5);
    const monDay = pad2(mon.getDate());
    const satDay = pad2(sat.getDate());
    const monMonth = MONTHS_SHORT_ES[mon.getMonth()];
    const satMonth = MONTHS_SHORT_ES[sat.getMonth()];
    if (mon.getMonth() === sat.getMonth() && mon.getFullYear() === sat.getFullYear()) {
      return `${monDay} al ${satDay} de ${monMonth}`;
    }
    return `${monDay} de ${monMonth} al ${satDay} de ${satMonth}`;
  }

  function incrementCorrelative(baseStr, offset) {
    const clean = String(baseStr || "").trim();
    if (!clean) return "";
    if (offset === 0) return clean;
    const match = clean.match(/^(.*?)(\d+)$/);
    if (!match) {
      return `${clean}-${offset + 1}`;
    }
    const prefix = match[1];
    const digits = match[2];
    const nextVal = BigInt(digits) + BigInt(offset);
    const padded = String(nextVal).padStart(digits.length, "0");
    return `${prefix}${padded}`;
  }

  function isoToDMY(value) {
    if (!value) return "";
    const s = String(value).trim();
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s;
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return s;
  }

  function parseDMY(str) {
    const m = String(str || "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return null;
    const day = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const year = parseInt(m[3], 10);
    if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const dt = new Date(year, month - 1, day);
    if (
      dt.getFullYear() !== year ||
      dt.getMonth() !== month - 1 ||
      dt.getDate() !== day
    ) {
      return null;
    }
    return { day, month, year, date: dt };
  }

  function isValidDMY(str) {
    return parseDMY(str) !== null;
  }

  function formatDateInputMask(raw) {
    const digits = String(raw || "").replace(/\D/g, "").slice(0, 8);
    if (digits.length <= 2) return digits;
    if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
    return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
  }

  function attachDateMask(input) {
    input.addEventListener("input", () => {
      const prev = input.value;
      const pos = input.selectionStart || 0;
      const digitsBefore = prev.slice(0, pos).replace(/\D/g, "").length;
      const formatted = formatDateInputMask(prev);
      input.value = formatted;

      let newPos = 0;
      let counted = 0;
      for (let i = 0; i < formatted.length; i++) {
        if (/\d/.test(formatted[i])) counted++;
        newPos = i + 1;
        if (counted >= digitsBefore) break;
      }
      if (digitsBefore === 0) newPos = 0;
      try {
        input.setSelectionRange(newPos, newPos);
      } catch (_) {
        // Sin soporte de seleccion
      }
    });
  }

  // --- Calendario popover ligero ---
  function renderCalendar() {
    const { viewYear, viewMonth, activeInput } = calState;
    elCalMonthLabel.textContent = `${MONTHS_ES[viewMonth]} ${viewYear}`;
    elCalGrid.innerHTML = "";

    const selected = activeInput ? parseDMY(activeInput.value) : null;
    const now = new Date();
    const todayY = now.getFullYear();
    const todayM = now.getMonth();
    const todayD = now.getDate();

    const firstDay = new Date(viewYear, viewMonth, 1);
    const startOffset = (firstDay.getDay() + 6) % 7; // Lunes = 0
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysInPrev = new Date(viewYear, viewMonth, 0).getDate();

    const cells = [];
    for (let i = startOffset - 1; i >= 0; i--) {
      cells.push({
        day: daysInPrev - i,
        month: viewMonth - 1,
        year: viewYear,
        other: true,
      });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ day: d, month: viewMonth, year: viewYear, other: false });
    }
    while (cells.length % 7 !== 0) {
      cells.push({
        day: cells.length - (startOffset + daysInMonth) + 1,
        month: viewMonth + 1,
        year: viewYear,
        other: true,
      });
    }

    cells.forEach((cell) => {
      const dt = new Date(cell.year, cell.month, cell.day);
      const y = dt.getFullYear();
      const m = dt.getMonth();
      const d = dt.getDate();

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cal-day";
      btn.textContent = String(d);
      if (cell.other) btn.classList.add("other-month");
      if (y === todayY && m === todayM && d === todayD) {
        btn.classList.add("today");
      }
      if (
        selected &&
        selected.year === y &&
        selected.month - 1 === m &&
        selected.day === d
      ) {
        btn.classList.add("selected");
      }
      btn.addEventListener("click", () => {
        if (calState.activeInput) {
          calState.activeInput.value = `${pad2(d)}/${pad2(m + 1)}/${y}`;
          calState.activeInput.dispatchEvent(new Event("change"));
        }
        closeCalendar();
      });
      elCalGrid.appendChild(btn);
    });
  }

  function openCalendarFor(input, anchorBtn) {
    calState.activeInput = input;
    const parsed = parseDMY(input.value);
    if (parsed) {
      calState.viewYear = parsed.year;
      calState.viewMonth = parsed.month - 1;
    } else {
      const now = new Date();
      calState.viewYear = now.getFullYear();
      calState.viewMonth = now.getMonth();
    }

    renderCalendar();
    elCalPopover.classList.remove("hidden");

    const rect = anchorBtn.getBoundingClientRect();
    const popW = elCalPopover.offsetWidth || 244;
    const popH = elCalPopover.offsetHeight || 250;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.right - popW;
    if (left < 8) left = rect.left;
    if (left + popW > vw - 8) left = vw - popW - 8;

    let top = rect.bottom + 4;
    if (top + popH > vh - 8) {
      top = Math.max(8, rect.top - popH - 4);
    }

    elCalPopover.style.left = `${left}px`;
    elCalPopover.style.top = `${top}px`;
  }

  function closeCalendar() {
    elCalPopover.classList.add("hidden");
    calState.activeInput = null;
  }

  // --- Utilidades de montos con comas automaticas ---
  function parseAmount(raw) {
    const cleaned = String(raw || "").replace(/,/g, "").trim();
    if (!cleaned) return NaN;
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : NaN;
  }

  function formatWithCommas(raw, finalizeDecimals = false) {
    let cleaned = String(raw || "").replace(/[^0-9.]/g, "");
    const dotIdx = cleaned.indexOf(".");
    let intPart = cleaned;
    let decPart = null;

    if (dotIdx !== -1) {
      intPart = cleaned.slice(0, dotIdx);
      decPart = cleaned.slice(dotIdx + 1).replace(/\./g, "").slice(0, 2);
    }

    if (intPart.length > 1) {
      intPart = intPart.replace(/^0+(?=\d)/, "");
    }
    if (!intPart && decPart !== null) {
      intPart = "0";
    }

    const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

    if (finalizeDecimals) {
      if (!withCommas && decPart === null) return "";
      const decimals = (decPart || "").padEnd(2, "0").slice(0, 2);
      return `${withCommas || "0"}.${decimals}`;
    }

    if (decPart !== null) {
      return `${withCommas}.${decPart}`;
    }
    return withCommas;
  }

  function attachAmountMask(input) {
    input.addEventListener("input", () => {
      const prev = input.value;
      const caret = input.selectionStart || 0;

      // Contar caracteres significativos (digitos y primer punto) antes del cursor
      let sigBefore = 0;
      let dotSeen = false;
      for (let i = 0; i < caret; i++) {
        const ch = prev[i];
        if (/\d/.test(ch)) {
          sigBefore++;
        } else if (ch === "." && !dotSeen) {
          sigBefore++;
          dotSeen = true;
        }
      }

      const formatted = formatWithCommas(prev, false);
      input.value = formatted;

      let newCaret = 0;
      let sigCount = 0;
      for (let i = 0; i < formatted.length; i++) {
        if (sigCount >= sigBefore) break;
        if (formatted[i] !== ",") sigCount++;
        newCaret = i + 1;
      }
      if (sigBefore === 0) newCaret = 0;

      try {
        input.setSelectionRange(newCaret, newCaret);
      } catch (_) {
        // Sin soporte de seleccion
      }
    });

    input.addEventListener("blur", () => {
      if (!input.value.trim()) return;
      input.value = formatWithCommas(input.value, true);
    });
  }

  function formatQ(num) {
    const n = Number(num) || 0;
    const absStr = Math.abs(n).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return n < -0.004 ? `-Q ${absStr}` : `Q ${absStr}`;
  }

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text == null ? "" : String(text);
    return div.innerHTML;
  }

  function showError(el, msg) {
    if (!msg) {
      el.textContent = "";
      el.classList.add("hidden");
    } else {
      el.textContent = msg;
      el.classList.remove("hidden");
    }
  }

  function setSaveStatus(text, tone = "") {
    elSaveStatus.textContent = text;
    elSaveStatus.classList.remove("saved", "error");
    if (tone) elSaveStatus.classList.add(tone);
  }

  // --- Persistencia en disco (/api/borrador) ---
  function buildDraftPayload() {
    return {
      empresa: elEmpresa.value.trim(),
      periodo: elPeriodo.value.trim(),
      porcentaje_comision: parseFloat(elPorcentaje.value || "7"),
      recibos: state.recibos,
      boletas_deposito: state.boletas_deposito,
    };
  }

  async function saveDraftToServer() {
    setSaveStatus("Guardando...");
    try {
      const res = await fetch("/api/borrador", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildDraftPayload()),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Error al guardar");
      }
      setSaveStatus("Guardado en disco", "saved");
      try {
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch (_) {
        // Sin accion
      }
    } catch (_) {
      setSaveStatus("Error al guardar", "error");
    }
  }

  function scheduleDraftSave() {
    if (state.saveTimer) clearTimeout(state.saveTimer);
    setSaveStatus("Pendiente...");
    state.saveTimer = setTimeout(() => {
      state.saveTimer = null;
      saveDraftToServer();
    }, 300);
  }

  async function loadDraftFromServer() {
    try {
      const res = await fetch("/api/borrador");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();

      if (data.empresa) elEmpresa.value = data.empresa;
      if (data.periodo !== undefined) elPeriodo.value = data.periodo;
      if (data.porcentaje_comision !== undefined) {
        elPorcentaje.value = data.porcentaje_comision;
      }

      const serverBoletas = Array.isArray(data.boletas_deposito)
        ? data.boletas_deposito
        : [];
      state.boletas_deposito = serverBoletas.map(normalizeBoleta);

      const serverRecibos = Array.isArray(data.recibos) ? data.recibos : [];
      if (serverRecibos.length > 0 || serverBoletas.length > 0) {
        state.recibos = serverRecibos.map(normalizeReciboDates);
        setSaveStatus("Guardado en disco", "saved");
        return;
      }

      // Migracion unica desde localStorage si el servidor aun no tiene datos
      const legacy = readLegacyDraft();
      if (legacy && legacy.recibos.length > 0) {
        if (legacy.empresa) elEmpresa.value = legacy.empresa;
        if (legacy.periodo) elPeriodo.value = legacy.periodo;
        if (legacy.porcentaje !== undefined) elPorcentaje.value = legacy.porcentaje;
        state.recibos = legacy.recibos.map(normalizeReciboDates);
        await saveDraftToServer();
        return;
      }

      if (serverRecibos.length === 0 && serverBoletas.length === 0 && !elPeriodo.value.trim()) {
        elPeriodo.value = getCurrentWeekPeriod();
      }

      if (data.ultima_actualizacion) {
        setSaveStatus("Guardado en disco", "saved");
      } else {
        setSaveStatus("Listo");
      }
    } catch (_) {
      // Respaldo si el servidor no responde
      const legacy = readLegacyDraft();
      if (legacy) {
        if (legacy.empresa) elEmpresa.value = legacy.empresa;
        if (legacy.periodo) elPeriodo.value = legacy.periodo;
        if (legacy.porcentaje !== undefined) elPorcentaje.value = legacy.porcentaje;
        state.recibos = legacy.recibos.map(normalizeReciboDates);
      }
      setSaveStatus("Sin conexion al disco", "error");
    }
  }

  function readLegacyDraft() {
    try {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.recibos)) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function normalizeDestino(dest) {
    const val = String(dest || "").trim().toUpperCase();
    if (val === "DM") return "DG";
    if (val === "DJM") return "DJG";
    return val;
  }

  function normalizeBanco(raw, allowEmpty = false) {
    const val = String(raw || "").trim().toLowerCase();
    if (!val) return allowEmpty ? "" : "Banrural";
    if (val === "bi" || val === "banco bi" || val === "banco industrial") return "BI";
    if (val === "banrural" || val === "banco banrural" || val === "banrural s.a" || val === "banrural s.a.") return "Banrural";
    if (val === "gyt" || val === "g&t" || val === "banco gyt" || val === "g&t continental") return "GYT";
    return "Banrural";
  }

  function normalizeReciboDates(r) {
    return {
      correlativo: r.correlativo,
      fecha_cobro: isoToDMY(r.fecha_cobro),
      cliente: r.cliente || "",
      documentos: r.documentos || "",
      pagos: Array.isArray(r.pagos)
        ? r.pagos.map((p) => {
            const fp = p.forma_pago || "Efectivo";
            return {
              monto: Number(String(p.monto || 0).replace(/,/g, "")) || 0,
              forma_pago: fp,
              banco: fp === "Efectivo" ? "" : normalizeBanco(p.banco),
              destino: normalizeDestino(p.destino),
              numero_documento: p.numero_documento || "",
              fecha_deposito: isoToDMY(p.fecha_deposito),
            };
          })
        : [],
    };
  }

  function normalizeBoleta(b) {
    return {
      cantidad_boletas: 1,
      monto: Number(String(b.monto || 0).replace(/,/g, "")) || 0,
      banco_cuenta: normalizeBanco(b.banco_cuenta),
      correlativo: String(b.correlativo || "").trim(),
      destino: normalizeDestino(b.destino),
      fecha_deposito: isoToDMY(b.fecha_deposito),
    };
  }

  function suggestNextCorrelativo() {
    if (state.recibos.length === 0) return "";
    const last = state.recibos[state.recibos.length - 1];
    return String((Number(last.correlativo) || 0) + 1);
  }

  // --- Filas de pago con divulgacion progresiva ---
  function renumberPagos() {
    const cards = elPagosContainer.querySelectorAll(".pago-card");
    cards.forEach((card, idx) => {
      const title = card.querySelector(".pago-card-title");
      title.textContent = cards.length > 1 ? `Pago #${idx + 1}` : "Pago";
      const btn = card.querySelector(".btn-remove-pago");
      btn.disabled = cards.length <= 1;
    });
  }

  function createPagoCard(initial = null) {
    const card = document.createElement("div");
    card.className = "pago-card";

    const montoStr =
      initial && initial.monto !== undefined && initial.monto !== ""
        ? formatWithCommas(String(initial.monto), true)
        : "";
    const formaVal = initial ? initial.forma_pago : "Efectivo";
    const bancoVal = initial && initial.banco ? normalizeBanco(initial.banco) : "Banrural";
    const destinoVal = initial && initial.destino ? initial.destino : "KM";
    const numVal = initial ? initial.numero_documento : "";
    const fechaDepVal = initial && initial.fecha_deposito
      ? isoToDMY(initial.fecha_deposito)
      : (elFechaCobro.value || todayDMY());

    card.innerHTML = `
      <div class="pago-card-head">
        <span class="pago-card-title">Pago</span>
        <button type="button" class="btn-remove-pago">Quitar</button>
      </div>
      <div class="row-2">
        <div class="field">
          <label>Monto (Q)</label>
          <input type="text" inputmode="decimal" class="p-monto" placeholder="0.00" value="${escapeHtml(montoStr)}" required>
        </div>
        <div class="field">
          <label>Forma de pago</label>
          <select class="p-forma">
            <option value="Efectivo">Efectivo</option>
            <option value="Cheque">Cheque</option>
            <option value="Deposito">Deposito</option>
            <option value="Transferencia">Transferencia</option>
          </select>
        </div>
      </div>
      <div class="pago-bank-fields hidden">
        <div class="row-2">
          <div class="field">
            <label>Banco</label>
            <select class="p-banco">
              <option value="Banrural">Banrural</option>
              <option value="BI">BI</option>
              <option value="GYT">GYT</option>
            </select>
          </div>
          <div class="field">
            <label>Destino</label>
            <select class="p-destino">
              <option value="KM">KM</option>
              <option value="DG">DG</option>
              <option value="DJG">DJG</option>
              <option value="SA">SA</option>
            </select>
          </div>
        </div>
        <div class="row-2">
          <div class="field">
            <label>Num. Cheque / Dep.</label>
            <input type="text" inputmode="numeric" class="p-numero" placeholder="Solo enteros" value="${escapeHtml(numVal)}">
          </div>
          <div class="field">
            <label>Fecha de deposito</label>
            <div class="date-control">
              <input type="text" class="date-input p-fecha-dep" placeholder="DD/MM/AAAA" maxlength="10" inputmode="numeric" autocomplete="off" value="${escapeHtml(fechaDepVal)}">
              <button type="button" class="date-btn p-date-btn" title="Abrir calendario" aria-label="Abrir calendario">
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                  <rect x="2" y="3" width="12" height="11" rx="1.2"></rect>
                  <line x1="2" y1="6.5" x2="14" y2="6.5"></line>
                  <line x1="5" y1="1.5" x2="5" y2="4"></line>
                  <line x1="11" y1="1.5" x2="11" y2="4"></line>
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    const inpMonto = card.querySelector(".p-monto");
    const selForma = card.querySelector(".p-forma");
    const bankBox = card.querySelector(".pago-bank-fields");
    const selBanco = card.querySelector(".p-banco");
    const selDestino = card.querySelector(".p-destino");
    const inpNum = card.querySelector(".p-numero");
    const inpFecha = card.querySelector(".p-fecha-dep");
    const btnDate = card.querySelector(".p-date-btn");
    const btnRemove = card.querySelector(".btn-remove-pago");

    function populateDestinos(forma, preferredDestino) {
      const opciones = DESTINOS_POR_FORMA[forma] || ["KM", "DG", "DJG", "SA"];
      const prev = preferredDestino !== undefined ? preferredDestino : selDestino.value;
      selDestino.innerHTML = opciones
        .map((opt) => `<option value="${opt}">${opt}</option>`)
        .join("");
      selDestino.value = opciones.includes(prev) ? prev : opciones[0];
    }

    selForma.value = formaVal;
    selBanco.value = bancoVal;
    populateDestinos(formaVal, destinoVal);

    attachAmountMask(inpMonto);
    attachDateMask(inpFecha);

    inpNum.addEventListener("input", () => {
      inpNum.value = inpNum.value.replace(/\D/g, "");
    });

    btnDate.addEventListener("click", (e) => {
      e.stopPropagation();
      openCalendarFor(inpFecha, btnDate);
    });

    function syncVisibility() {
      const isCash = selForma.value === "Efectivo";
      bankBox.classList.toggle("hidden", isCash);
      if (!isCash) {
        populateDestinos(selForma.value);
        if (!inpFecha.value.trim()) {
          inpFecha.value = elFechaCobro.value || todayDMY();
        }
      }
    }

    selForma.addEventListener("change", syncVisibility);
    btnRemove.addEventListener("click", () => {
      if (elPagosContainer.children.length > 1) {
        card.remove();
        renumberPagos();
      }
    });

    elPagosContainer.appendChild(card);
    syncVisibility();
    renumberPagos();
  }

  function resetForm() {
    state.editingIndex = -1;
    elFormTitle.textContent = "Nuevo recibo";
    elEditBadge.classList.add("hidden");
    elBtnSubmit.textContent = "Agregar recibo";
    elBtnCancelEdit.classList.add("hidden");

    elCorrelativo.value = suggestNextCorrelativo();
    if (!elFechaCobro.value.trim()) elFechaCobro.value = todayDMY();
    elCliente.value = "";
    elDocumentos.value = "";
    elPagosContainer.innerHTML = "";
    createPagoCard();
    showError(elFormError, "");
  }

  function collectFormRecibo() {
    const correlativo = parseInt(elCorrelativo.value, 10);
    if (!Number.isInteger(correlativo) || correlativo <= 0) {
      throw new Error("El correlativo debe ser un numero entero positivo.");
    }

    const fecha_cobro = elFechaCobro.value.trim();
    if (!isValidDMY(fecha_cobro)) {
      throw new Error("Ingrese una fecha de cobro valida (DD/MM/AAAA).");
    }

    const cliente = elCliente.value.trim();
    if (!cliente) {
      throw new Error("Ingrese el nombre del cliente.");
    }

    const documentos = elDocumentos.value.trim();
    if (!documentos) {
      throw new Error("Ingrese los documentos cancelados.");
    }

    const pagoCards = elPagosContainer.querySelectorAll(".pago-card");
    const pagos = [];
    pagoCards.forEach((card, idx) => {
      const monto = parseAmount(card.querySelector(".p-monto").value);
      if (Number.isNaN(monto) || monto <= 0) {
        throw new Error(`Pago #${idx + 1}: ingrese un monto mayor a 0.`);
      }

      const forma_pago = card.querySelector(".p-forma").value;
      if (forma_pago === "Efectivo") {
        pagos.push({
          monto: Math.round(monto * 100) / 100,
          forma_pago,
          banco: "",
          destino: "",
          numero_documento: "",
          fecha_deposito: "",
        });
      } else {
        const banco = card.querySelector(".p-banco").value;
        const destino = card.querySelector(".p-destino").value;
        const numero_documento = card.querySelector(".p-numero").value.trim();
        const fecha_deposito = card.querySelector(".p-fecha-dep").value.trim();

        if (!/^\d+$/.test(numero_documento)) {
          throw new Error(
            `Pago #${idx + 1}: el numero de cheque, deposito o transferencia debe contener solo digitos.`
          );
        }
        if (!isValidDMY(fecha_deposito)) {
          throw new Error(
            `Pago #${idx + 1}: ingrese una fecha de deposito valida (DD/MM/AAAA).`
          );
        }
        pagos.push({
          monto: Math.round(monto * 100) / 100,
          forma_pago,
          banco,
          destino,
          numero_documento,
          fecha_deposito,
        });
      }
    });

    return { correlativo, fecha_cobro, cliente, documentos, pagos };
  }

  // --- Pestanas y cuadre de boletas de deposito ---
  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function switchTab(tabName) {
    state.activeTab = tabName === "boletas" ? "boletas" : "recibos";
    const showBoletas = state.activeTab === "boletas";
    elViewRecibos.classList.toggle("hidden", showBoletas);
    elViewBoletas.classList.toggle("hidden", !showBoletas);
    elTabButtons.forEach((btn) => {
      const isActive = btn.dataset.tab === state.activeTab;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
    });
    closeCalendar();
    if (showBoletas) {
      updateCuadreUI();
    }
  }

  function computeLiveCuadre() {
    let totalMontos = 0;
    let totalEfectivo = 0;
    state.recibos.forEach((r) => {
      r.pagos.forEach((p) => {
        const m = Number(p.monto) || 0;
        totalMontos += m;
        if (p.forma_pago === "Efectivo") totalEfectivo += m;
      });
    });
    totalMontos = round2(totalMontos);
    totalEfectivo = round2(totalEfectivo);

    const pctRaw = parseFloat(elPorcentaje.value);
    const pct = Number.isFinite(pctRaw) && pctRaw >= 0 && pctRaw <= 100 ? pctRaw : 7;
    const comision = round2(totalMontos * (pct / 100));
    const meta = totalEfectivo >= comision ? round2(totalEfectivo - comision) : 0;

    let depositado = 0;
    const totalBoletasCount = state.boletas_deposito.length;
    state.boletas_deposito.forEach((b) => {
      depositado += Number(b.monto) || 0;
    });
    depositado = round2(depositado);
    const diff = round2(meta - depositado);

    let estado = "cuadrado";
    if (Math.abs(diff) < 0.005) {
      estado = "cuadrado";
    } else if (diff > 0) {
      estado = "faltante";
    } else {
      estado = "excedente";
    }

    return {
      totalMontos,
      totalEfectivo,
      pct,
      comision,
      meta,
      depositado,
      totalBoletasCount,
      diff: Math.abs(diff) < 0.005 ? 0 : diff,
      estado,
    };
  }

  function updateCuadreUI() {
    const c = computeLiveCuadre();
    elTabRecibosCount.textContent = String(state.recibos.length);
    elTabBoletasCount.textContent = String(c.totalBoletasCount);

    elCEfectivo.textContent = formatQ(c.totalEfectivo);
    elCComisionLabel.textContent = `Comision (${c.pct}%)`;
    elCComision.textContent = formatQ(c.comision);
    elCMeta.textContent = formatQ(c.meta);
    elCDepositado.textContent = formatQ(c.depositado);

    elCDiffBox.classList.remove("cuadrado", "faltante", "excedente");
    elCuadreStatusBadge.classList.remove("cuadrado", "faltante", "excedente");
    elTabCuadrePill.classList.remove("cuadrado", "faltante", "excedente");

    if (state.recibos.length === 0 && state.boletas_deposito.length === 0) {
      elCDiffLabel.textContent = "Cuadre / Diferencia";
      elCDiff.textContent = formatQ(0);
      elCuadreStatusBadge.textContent = "Sin recibos";
      elTabCuadrePill.classList.add("hidden");
    } else {
      elCDiffBox.classList.add(c.estado);
      elCuadreStatusBadge.classList.add(c.estado);
      elTabCuadrePill.classList.add(c.estado);
      elTabCuadrePill.classList.remove("hidden");

      if (c.estado === "cuadrado") {
        elCDiffLabel.textContent = "Cuadrado";
        elCDiff.textContent = formatQ(0);
        elCuadreStatusBadge.textContent = "Cuadrado";
        elTabCuadrePill.textContent = "Cuadrado";
      } else if (c.estado === "faltante") {
        elCDiffLabel.textContent = "Falta depositar";
        elCDiff.textContent = formatQ(c.diff);
        elCuadreStatusBadge.textContent = `Falta ${formatQ(c.diff)}`;
        elTabCuadrePill.textContent = "Pendiente";
      } else {
        elCDiffLabel.textContent = "Excedente";
        elCDiff.textContent = formatQ(c.diff);
        elCuadreStatusBadge.textContent = `Excedente ${formatQ(Math.abs(c.diff))}`;
        elTabCuadrePill.textContent = "Excedente";
      }
    }

    if (c.diff > 0 && state.editingBoletaIndex === -1) {
      elBtnFillSaldo.textContent = `Completar saldo pendiente (${formatQ(c.diff)})`;
      elBtnFillSaldo.classList.remove("hidden");
    } else {
      elBtnFillSaldo.classList.add("hidden");
    }

    elBoletasCountBadge.textContent =
      c.totalBoletasCount === 1 ? "1 boleta" : `${c.totalBoletasCount} boletas`;
    elBoletasSubtotalPreview.textContent =
      `Depositado: ${formatQ(c.depositado)} | ${c.totalBoletasCount} ${c.totalBoletasCount === 1 ? "boleta" : "boletas"}`;
    elBtnGenerarB.disabled = state.recibos.length === 0;
  }

  function renderBoletasTable() {
    elBoletasTbody.innerHTML = "";
    const c = computeLiveCuadre();

    if (state.boletas_deposito.length === 0) {
      elBoletasTbody.innerHTML =
        '<tr class="empty-row"><td colspan="8">No hay boletas de deposito registradas. Agregue la primera en el panel izquierdo.</td></tr>';
      updateCuadreUI();
      return;
    }

    let acumulado = 0;
    state.boletas_deposito.forEach((b, idx) => {
      acumulado = round2(acumulado + (Number(b.monto) || 0));
      const saldoRestante = round2(c.meta - acumulado);
      const tr = document.createElement("tr");
      if (idx % 2 === 1) tr.className = "recibo-alt";
      tr.innerHTML = `
        <td class="col-center">${idx + 1}</td>
        <td class="col-center">${escapeHtml(isoToDMY(b.fecha_deposito))}</td>
        <td>${escapeHtml(b.banco_cuenta)}</td>
        <td>${escapeHtml(b.correlativo)}</td>
        <td class="col-center">${escapeHtml(b.destino || "-")}</td>
        <td class="col-right">${escapeHtml(formatQ(b.monto))}</td>
        <td class="col-right">${escapeHtml(formatQ(Math.abs(saldoRestante) < 0.005 ? 0 : saldoRestante))}</td>
        <td class="col-center">
          <div class="row-actions">
            <button type="button" class="link-btn" data-baction="edit" data-idx="${idx}">Editar</button>
            <button type="button" class="link-btn link-btn-danger" data-baction="delete" data-idx="${idx}">Quitar</button>
          </div>
        </td>
      `;
      elBoletasTbody.appendChild(tr);
    });

    updateCuadreUI();
  }

  function updateBatchSummary() {
    const rows = elBBatchList.querySelectorAll(".batch-row");
    let total = 0;
    let validCount = 0;
    rows.forEach((row) => {
      const m = parseAmount(row.querySelector(".batch-monto").value);
      if (!Number.isNaN(m) && m > 0) {
        total += m;
        validCount++;
      }
    });
    total = round2(total);
    const c = computeLiveCuadre();
    const saldoProy = round2(c.diff - total);
    const saldoAbs = Math.abs(saldoProy) < 0.005 ? 0 : saldoProy;
    let saldoText = "";
    if (c.meta > 0 || state.recibos.length > 0) {
      if (saldoAbs === 0) {
        saldoText = " | Quedaria cuadrado";
      } else if (saldoAbs > 0) {
        saldoText = ` | Faltarian ${formatQ(saldoAbs)}`;
      } else {
        saldoText = ` | Excedente ${formatQ(Math.abs(saldoAbs))}`;
      }
    }
    elBBatchSummary.textContent =
      `${rows.length} ${rows.length === 1 ? "boleta" : "boletas"} (${validCount} con monto) | Lote: ${formatQ(total)}${saldoText}`;

    const skipBtns = elBBatchList.querySelectorAll(".batch-skip");
    skipBtns.forEach((b) => {
      b.disabled = rows.length <= 1;
    });

    if (state.boletaMode === "batch" && state.editingBoletaIndex === -1) {
      elBtnSubmitBoleta.textContent =
        rows.length === 1 ? "Agregar 1 boleta" : `Agregar ${rows.length} boletas`;
    }
  }

  function renumberBatchRows() {
    elBBatchList.querySelectorAll(".batch-row").forEach((row, idx) => {
      const idxEl = row.querySelector(".batch-idx");
      if (idxEl) idxEl.textContent = String(idx + 1);
    });
  }

  function createBatchRow(correlativo, montoStr, indexNum) {
    const row = document.createElement("div");
    row.className = "batch-row";
    row.innerHTML = `
      <span class="batch-idx">${indexNum}</span>
      <input type="text" class="batch-corr" placeholder="Correlativo" value="${escapeHtml(correlativo)}" autocomplete="off">
      <input type="text" inputmode="decimal" class="batch-monto" placeholder="0.00" value="${escapeHtml(montoStr)}">
      <button type="button" class="batch-skip" title="Omitir esta boleta" aria-label="Omitir esta boleta">x</button>
    `;
    const inpMonto = row.querySelector(".batch-monto");
    attachAmountMask(inpMonto);
    inpMonto.addEventListener("input", updateBatchSummary);
    inpMonto.addEventListener("blur", updateBatchSummary);

    row.querySelector(".batch-skip").addEventListener("click", () => {
      if (elBBatchList.querySelectorAll(".batch-row").length <= 1) return;
      row.remove();
      renumberBatchRows();
      updateBatchSummary();
    });
    return row;
  }

  function rebuildBatchRows(preserveEdited = true) {
    const prevAmounts = [];
    if (preserveEdited) {
      elBBatchList.querySelectorAll(".batch-row").forEach((row) => {
        prevAmounts.push(row.querySelector(".batch-monto").value);
      });
    }

    const startRaw = elBBatchStart.value.trim();
    const countRaw = parseInt(elBBatchCount.value, 10);
    const count = Number.isInteger(countRaw) ? Math.min(50, Math.max(2, countRaw)) : 5;
    const baseStr = elBBatchBase.value.trim()
      ? formatWithCommas(elBBatchBase.value, true)
      : "";

    elBBatchList.innerHTML = "";
    for (let i = 0; i < count; i++) {
      const corr = startRaw ? incrementCorrelative(startRaw, i) : "";
      const montoVal =
        preserveEdited && prevAmounts[i] !== undefined && prevAmounts[i] !== ""
          ? prevAmounts[i]
          : baseStr;
      elBBatchList.appendChild(createBatchRow(corr, montoVal, i + 1));
    }
    updateBatchSummary();
  }

  function setBoletaMode(mode) {
    state.boletaMode = mode === "batch" ? "batch" : "single";
    const isBatch = state.boletaMode === "batch";
    elBoletaSingleBlock.classList.toggle("hidden", isBatch);
    elBoletaBatchBlock.classList.toggle("hidden", !isBatch);
    elBoletaModeBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.bmode === state.boletaMode);
    });
    showError(elBoletaFormError, "");

    if (isBatch) {
      elBoletaFormTitle.textContent = "Lote de boletas consecutivas";
      if (!elBBatchStart.value.trim()) {
        if (elBCorrelativo.value.trim()) {
          elBBatchStart.value = elBCorrelativo.value.trim();
        } else if (state.boletas_deposito.length > 0) {
          const last = state.boletas_deposito[state.boletas_deposito.length - 1];
          elBBatchStart.value = incrementCorrelative(last.correlativo, 1);
        }
      }
      if (elBBatchList.children.length === 0) {
        rebuildBatchRows(false);
      } else {
        updateBatchSummary();
      }
    } else if (state.editingBoletaIndex === -1) {
      elBoletaFormTitle.textContent = "Nueva boleta de deposito";
      elBtnSubmitBoleta.textContent = "Agregar boleta";
    }
  }

  function resetBoletaForm(keepDefaults = false) {
    state.editingBoletaIndex = -1;
    elBoletaEditBadge.classList.add("hidden");
    elBtnCancelBoletaEdit.classList.add("hidden");
    elBoletaModeSwitch.classList.remove("hidden");

    const prevBanco = elBBanco.value;
    const prevDestino = elBDestino.value;
    const prevCorr = elBCorrelativo.value.trim();

    elBMonto.value = "";
    elBCorrelativo.value =
      keepDefaults && prevCorr ? incrementCorrelative(prevCorr, 1) : "";
    if (!keepDefaults) {
      elBBanco.value = "Banrural";
      elBDestino.value = "KM";
      elBBatchStart.value = "";
      elBBatchBase.value = "";
      elBBatchCount.value = "5";
      elBBatchList.innerHTML = "";
    } else {
      elBBanco.value = prevBanco;
      elBDestino.value = prevDestino;
    }

    if (!elBFecha.value.trim()) elBFecha.value = todayDMY();
    showError(elBoletaFormError, "");

    if (state.boletaMode === "batch") {
      if (keepDefaults) {
        elBBatchStart.value =
          state.boletas_deposito.length > 0
            ? incrementCorrelative(
                state.boletas_deposito[state.boletas_deposito.length - 1].correlativo,
                1
              )
            : "";
        elBBatchBase.value = "";
        rebuildBatchRows(false);
      } else {
        rebuildBatchRows(false);
      }
    } else {
      elBoletaFormTitle.textContent = "Nueva boleta de deposito";
      elBtnSubmitBoleta.textContent = "Agregar boleta";
    }
    updateCuadreUI();
  }

  function collectFormBoleta() {
    const monto = parseAmount(elBMonto.value);
    if (Number.isNaN(monto) || monto <= 0) {
      throw new Error("Ingrese un monto de deposito mayor a 0.");
    }

    const banco_cuenta = elBBanco.value.trim();
    if (!banco_cuenta) {
      throw new Error("Ingrese el banco o numero de cuenta.");
    }

    const correlativo = elBCorrelativo.value.trim();
    if (!correlativo) {
      throw new Error("Ingrese el correlativo o numero de boleta(s).");
    }

    const destino = elBDestino.value;
    const fecha_deposito = elBFecha.value.trim();
    if (!isValidDMY(fecha_deposito)) {
      throw new Error("Ingrese una fecha de deposito valida (DD/MM/AAAA).");
    }

    return {
      cantidad_boletas: 1,
      monto: round2(monto),
      banco_cuenta,
      correlativo,
      destino,
      fecha_deposito,
    };
  }

  function collectFormBatchBoletas() {
    const banco_cuenta = elBBanco.value.trim();
    if (!banco_cuenta) {
      throw new Error("Ingrese el banco o numero de cuenta.");
    }
    const destino = elBDestino.value;
    const fecha_deposito = elBFecha.value.trim();
    if (!isValidDMY(fecha_deposito)) {
      throw new Error("Ingrese una fecha de deposito valida (DD/MM/AAAA).");
    }

    const rows = elBBatchList.querySelectorAll(".batch-row");
    if (rows.length === 0) {
      throw new Error("No hay filas en la vista previa del lote.");
    }

    const result = [];
    rows.forEach((row, idx) => {
      const correlativo = row.querySelector(".batch-corr").value.trim();
      if (!correlativo) {
        throw new Error(`Fila #${idx + 1} del lote: ingrese el correlativo.`);
      }
      const monto = parseAmount(row.querySelector(".batch-monto").value);
      if (Number.isNaN(monto) || monto <= 0) {
        throw new Error(`Fila #${idx + 1} del lote: ingrese un monto mayor a 0.`);
      }
      result.push({
        cantidad_boletas: 1,
        monto: round2(monto),
        banco_cuenta,
        correlativo,
        destino,
        fecha_deposito,
      });
    });
    return result;
  }

  function startEditBoleta(idx) {
    const b = state.boletas_deposito[idx];
    if (!b) return;
    state.editingBoletaIndex = idx;
    setBoletaMode("single");
    elBoletaModeSwitch.classList.add("hidden");
    elBoletaFormTitle.textContent = `Editando boleta #${idx + 1}`;
    elBoletaEditBadge.classList.remove("hidden");
    elBtnSubmitBoleta.textContent = "Guardar cambios";
    elBtnCancelBoletaEdit.classList.remove("hidden");

    elBMonto.value = formatWithCommas(String(b.monto || ""), true);
    elBBanco.value = normalizeBanco(b.banco_cuenta);
    elBCorrelativo.value = b.correlativo || "";
    elBDestino.value = b.destino || "";
    elBFecha.value = isoToDMY(b.fecha_deposito) || todayDMY();
    showError(elBoletaFormError, "");
    updateCuadreUI();
    elBMonto.focus();
  }

  // --- Renderizado de tabla con filtro ---
  function renderTable() {
    elTbody.innerHTML = "";
    const totalRecibos = state.recibos.length;
    let totalPagos = 0;
    let totalCapturado = 0;

    state.recibos.forEach((r) => {
      r.pagos.forEach((p) => {
        totalPagos++;
        totalCapturado += Number(p.monto) || 0;
      });
    });

    elCountBadge.textContent =
      totalRecibos === 1
        ? `1 recibo / ${totalPagos} ${totalPagos === 1 ? "pago" : "pagos"}`
        : `${totalRecibos} recibos / ${totalPagos} pagos`;
    elSubtotalPreview.textContent = `Total capturado: ${formatQ(totalCapturado)}`;
    elBtnGenerar.disabled = totalRecibos === 0;
    updateCuadreUI();

    if (totalRecibos === 0) {
      elTbody.innerHTML =
        '<tr class="empty-row"><td colspan="11">No hay recibos registrados. Ingrese el primero en el panel izquierdo.</td></tr>';
      return;
    }

    const q = state.filterText.trim().toLowerCase();
    const visible = [];
    state.recibos.forEach((recibo, rIdx) => {
      if (!q) {
        visible.push({ recibo, rIdx });
        return;
      }
      const match =
        String(recibo.correlativo).includes(q) ||
        recibo.cliente.toLowerCase().includes(q) ||
        recibo.documentos.toLowerCase().includes(q) ||
        recibo.pagos.some(
          (p) =>
            p.forma_pago.toLowerCase().includes(q) ||
            (p.banco || "").toLowerCase().includes(q) ||
            (p.numero_documento || "").includes(q)
        );
      if (match) visible.push({ recibo, rIdx });
    });

    if (visible.length === 0) {
      elTbody.innerHTML =
        '<tr class="empty-row"><td colspan="11">No se encontraron recibos con ese criterio de busqueda.</td></tr>';
      return;
    }

    visible.forEach(({ recibo, rIdx }, visIdx) => {
      const rowSpan = recibo.pagos.length;
      const altClass = visIdx % 2 === 1 ? "recibo-alt" : "";

      recibo.pagos.forEach((pago, pIdx) => {
        const tr = document.createElement("tr");
        if (altClass) tr.className = altClass;

        let html = "";
        if (pIdx === 0) {
          html += `
            <td class="col-center" rowspan="${rowSpan}">${escapeHtml(recibo.correlativo)}</td>
            <td class="col-center" rowspan="${rowSpan}">${escapeHtml(isoToDMY(recibo.fecha_cobro))}</td>
            <td rowspan="${rowSpan}">${escapeHtml(recibo.cliente)}</td>
            <td rowspan="${rowSpan}">${escapeHtml(recibo.documentos)}</td>
          `;
        }

        html += `
          <td class="col-right">${escapeHtml(formatQ(pago.monto))}</td>
          <td class="col-center">${escapeHtml(pago.forma_pago)}</td>
          <td class="col-center">${escapeHtml(pago.banco || "-")}</td>
          <td class="col-center">${escapeHtml(pago.destino || "-")}</td>
          <td class="col-center">${escapeHtml(pago.numero_documento || "-")}</td>
          <td class="col-center">${escapeHtml(isoToDMY(pago.fecha_deposito) || "-")}</td>
        `;

        if (pIdx === 0) {
          html += `
            <td class="col-center" rowspan="${rowSpan}">
              <div class="row-actions">
                <button type="button" class="link-btn" data-action="edit" data-idx="${rIdx}">Editar</button>
                <button type="button" class="link-btn link-btn-danger" data-action="delete" data-idx="${rIdx}">Quitar</button>
              </div>
            </td>
          `;
        }

        tr.innerHTML = html;
        elTbody.appendChild(tr);
      });
    });
  }

  function startEdit(idx) {
    const r = state.recibos[idx];
    if (!r) return;
    state.editingIndex = idx;
    elFormTitle.textContent = `Editando recibo #${r.correlativo}`;
    elEditBadge.classList.remove("hidden");
    elBtnSubmit.textContent = "Guardar cambios";
    elBtnCancelEdit.classList.remove("hidden");

    elCorrelativo.value = r.correlativo;
    elFechaCobro.value = isoToDMY(r.fecha_cobro);
    elCliente.value = r.cliente;
    elDocumentos.value = r.documentos;

    elPagosContainer.innerHTML = "";
    r.pagos.forEach((p) => createPagoCard(p));
    showError(elFormError, "");
    elCorrelativo.focus();
  }

  function renderResult(data) {
    const r = data.resumen;
    document.getElementById("kpi-total").textContent = formatQ(r.total_montos);
    document.getElementById("kpi-comision-label").textContent =
      `Comision (${r.porcentaje_comision}%)`;
    document.getElementById("kpi-comision").textContent = formatQ(r.comision);
    document.getElementById("kpi-efectivo").textContent = formatQ(r.total_efectivo);

    const lblDep = document.getElementById("kpi-depositar-label");
    const valDep = document.getElementById("kpi-depositar");
    const noteDep = document.getElementById("kpi-depositar-note");

    if (r.efectivo_cubre_comision) {
      lblDep.textContent = "Total a depositar";
      valDep.textContent = formatQ(r.total_a_depositar);
      noteDep.textContent = `Efectivo menos comision descontada. Archivo: ${data.archivos.excel.nombre.replace(/\.xlsx$/i, "")}`;
    } else {
      lblDep.textContent = "Total a depositar";
      valDep.textContent = formatQ(0);
      noteDep.textContent = `Comision pendiente a favor del vendedor: ${formatQ(r.saldo_comision_pendiente)}.`;
    }

    state.lastGenerated = data.archivos;

    const linkExcel = document.getElementById("link-excel");
    const linkPdf = document.getElementById("link-pdf");
    linkExcel.href = data.archivos.excel.url;
    linkExcel.setAttribute("download", data.archivos.excel.nombre);
    linkPdf.href = data.archivos.pdf.url;
    linkPdf.setAttribute("download", data.archivos.pdf.nombre);

    const linkExcelB = document.getElementById("link-excel-b");
    const linkPdfB = document.getElementById("link-pdf-b");
    linkExcelB.href = data.archivos.excel.url;
    linkExcelB.setAttribute("download", data.archivos.excel.nombre);
    linkPdfB.href = data.archivos.pdf.url;
    linkPdfB.setAttribute("download", data.archivos.pdf.nombre);

    const noteB = document.getElementById("result-note-b");
    const baseLabel = data.archivos.excel.nombre.replace(/\.xlsx$/i, "");
    if (r.total_boletas_count > 0) {
      const labelEstado =
        r.estado_cuadre === "cuadrado"
          ? "Cuadrado"
          : r.estado_cuadre === "faltante"
            ? `Falta depositar ${formatQ(r.diferencia_cuadre)}`
            : `Excedente ${formatQ(Math.abs(r.diferencia_cuadre))}`;
      noteB.textContent = `${baseLabel} | ${r.total_boletas_count} boleta(s) | ${labelEstado}.`;
    } else {
      noteB.textContent = `Archivo listo: ${baseLabel}`;
    }

    if (data.memoria_mb !== undefined) {
      elRamBadge.textContent = `RAM: ${data.memoria_mb} MB`;
    }

    elResultStrip.classList.remove("hidden");
    elResultStripB.classList.remove("hidden");
  }

  async function saveGeneratedFile(kind) {
    const fileInfo = state.lastGenerated && state.lastGenerated[kind];
    if (!fileInfo) return;

    const noteDep = document.getElementById("kpi-depositar-note");
    const noteB = document.getElementById("result-note-b");

    if (typeof window.showSaveFilePicker === "function") {
      try {
        const types =
          kind === "excel"
            ? [
                {
                  description: "Archivo de Excel",
                  accept: {
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
                  },
                },
              ]
            : [
                {
                  description: "Documento PDF",
                  accept: { "application/pdf": [".pdf"] },
                },
              ];

        const handle = await window.showSaveFilePicker({
          suggestedName: fileInfo.nombre,
          types,
        });
        const res = await fetch(fileInfo.url);
        if (!res.ok) {
          throw new Error("No se pudo obtener el archivo generado.");
        }
        const blob = await res.blob();
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();

        const msg = `Archivo guardado: ${handle.name}`;
        noteDep.textContent = msg;
        noteB.textContent = msg;
      } catch (err) {
        if (err && err.name === "AbortError") {
          return;
        }
        showError(elGenerateError, err.message || "No se pudo guardar el archivo.");
        showError(elGenerateErrorB, err.message || "No se pudo guardar el archivo.");
      }
      return;
    }

    // Respaldo para navegadores sin File System Access API (ej. Firefox)
    const a = document.createElement("a");
    a.href = fileInfo.url;
    a.download = fileInfo.nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function runGenerate() {
    showError(elGenerateError, "");
    showError(elGenerateErrorB, "");
    elBtnGenerar.disabled = true;
    elBtnGenerarB.disabled = true;
    const prevText = elBtnGenerar.textContent;
    elBtnGenerar.textContent = "Generando...";
    elBtnGenerarB.textContent = "Generando...";

    try {
      const res = await fetch("/api/generar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildDraftPayload()),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "No se pudo generar la liquidacion.");
      }
      renderResult(data);
    } catch (err) {
      showError(elGenerateError, err.message);
      showError(elGenerateErrorB, err.message);
    } finally {
      const disabled = state.recibos.length === 0;
      elBtnGenerar.disabled = disabled;
      elBtnGenerarB.disabled = disabled;
      elBtnGenerar.textContent = prevText;
      elBtnGenerarB.textContent = prevText;
    }
  }

  async function refreshHealth() {
    try {
      const res = await fetch("/api/salud");
      if (!res.ok) return;
      const data = await res.json();
      if (data.memoria_mb !== undefined) {
        elRamBadge.textContent = `RAM: ${data.memoria_mb} MB`;
      }
    } catch (_) {
      // Sin accion
    }
  }

  // --- Eventos ---
  attachDateMask(elFechaCobro);
  attachDateMask(elBFecha);
  attachAmountMask(elBMonto);
  attachAmountMask(elBBatchBase);

  elBoletaModeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.editingBoletaIndex !== -1) return;
      setBoletaMode(btn.dataset.bmode);
    });
  });

  elBBatchStart.addEventListener("input", () => {
    const startRaw = elBBatchStart.value.trim();
    const rows = elBBatchList.querySelectorAll(".batch-row");
    rows.forEach((row, idx) => {
      row.querySelector(".batch-corr").value = startRaw
        ? incrementCorrelative(startRaw, idx)
        : "";
    });
  });

  elBBatchCount.addEventListener("input", () => {
    const v = parseInt(elBBatchCount.value, 10);
    if (!Number.isInteger(v) || v < 2 || v > 50) return;
    rebuildBatchRows(true);
  });

  elBBatchCount.addEventListener("change", () => {
    const v = parseInt(elBBatchCount.value, 10);
    const clamped = Number.isInteger(v) ? Math.min(50, Math.max(2, v)) : 5;
    elBBatchCount.value = String(clamped);
    rebuildBatchRows(true);
  });

  elBtnApplyBase.addEventListener("click", () => {
    const baseStr = elBBatchBase.value.trim()
      ? formatWithCommas(elBBatchBase.value, true)
      : "";
    elBBatchBase.value = baseStr;
    elBBatchList.querySelectorAll(".batch-monto").forEach((inp) => {
      inp.value = baseStr;
    });
    updateBatchSummary();
  });

  elTabButtons.forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll(".date-btn[data-target]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const target = document.getElementById(btn.dataset.target);
      if (target) openCalendarFor(target, btn);
    });
  });

  elCalPrev.addEventListener("click", (e) => {
    e.stopPropagation();
    calState.viewMonth--;
    if (calState.viewMonth < 0) {
      calState.viewMonth = 11;
      calState.viewYear--;
    }
    renderCalendar();
  });

  elCalNext.addEventListener("click", (e) => {
    e.stopPropagation();
    calState.viewMonth++;
    if (calState.viewMonth > 11) {
      calState.viewMonth = 0;
      calState.viewYear++;
    }
    renderCalendar();
  });

  elCalToday.addEventListener("click", (e) => {
    e.stopPropagation();
    if (calState.activeInput) {
      calState.activeInput.value = todayDMY();
      calState.activeInput.dispatchEvent(new Event("change"));
    }
    closeCalendar();
  });

  elCalPopover.addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", () => closeCalendar());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeCalendar();
  });

  elForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const recibo = collectFormRecibo();
      if (state.editingIndex >= 0) {
        state.recibos[state.editingIndex] = recibo;
      } else {
        state.recibos.push(recibo);
      }
      renderTable();
      renderBoletasTable();
      resetForm();
      elCliente.focus();
      await saveDraftToServer();
    } catch (err) {
      showError(elFormError, err.message);
    }
  });

  elBtnAddPago.addEventListener("click", () => createPagoCard());
  elBtnCancelEdit.addEventListener("click", resetForm);

  elSearchInput.addEventListener("input", () => {
    state.filterText = elSearchInput.value;
    renderTable();
  });

  elTbody.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const idx = parseInt(btn.dataset.idx, 10);
    if (btn.dataset.action === "edit") {
      startEdit(idx);
    } else if (btn.dataset.action === "delete") {
      state.recibos.splice(idx, 1);
      if (state.editingIndex === idx) resetForm();
      renderTable();
      renderBoletasTable();
      await saveDraftToServer();
    }
  });

  elBoletaForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      if (state.boletaMode === "batch" && state.editingBoletaIndex === -1) {
        const lote = collectFormBatchBoletas();
        state.boletas_deposito.push(...lote);
        renderBoletasTable();
        resetBoletaForm(true);
        await saveDraftToServer();
        return;
      }

      const boleta = collectFormBoleta();
      const wasEditing = state.editingBoletaIndex >= 0;
      if (wasEditing) {
        state.boletas_deposito[state.editingBoletaIndex] = boleta;
      } else {
        state.boletas_deposito.push(boleta);
      }
      renderBoletasTable();
      resetBoletaForm(!wasEditing);
      elBMonto.focus();
      await saveDraftToServer();
    } catch (err) {
      showError(elBoletaFormError, err.message);
    }
  });

  elBtnCancelBoletaEdit.addEventListener("click", () => resetBoletaForm(false));

  elBtnFillSaldo.addEventListener("click", () => {
    const c = computeLiveCuadre();
    if (c.diff > 0) {
      elBMonto.value = formatWithCommas(c.diff.toFixed(2), true);
      elBMonto.focus();
    }
  });

  elBoletasTbody.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-baction]");
    if (!btn) return;
    const idx = parseInt(btn.dataset.idx, 10);
    if (btn.dataset.baction === "edit") {
      startEditBoleta(idx);
    } else if (btn.dataset.baction === "delete") {
      state.boletas_deposito.splice(idx, 1);
      if (state.editingBoletaIndex === idx) resetBoletaForm();
      renderBoletasTable();
      await saveDraftToServer();
    }
  });

  elBtnGenerar.addEventListener("click", runGenerate);
  elBtnGenerarB.addEventListener("click", runGenerate);

  ["link-excel", "link-excel-b"].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener("click", (e) => {
      e.preventDefault();
      saveGeneratedFile("excel");
    });
  });

  ["link-pdf", "link-pdf-b"].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener("click", (e) => {
      e.preventDefault();
      saveGeneratedFile("pdf");
    });
  });

  elBtnSample.addEventListener("click", async () => {
    elEmpresa.value = "PLASTICOS GAMA / Deptos.";
    elPeriodo.value = "07 al 12 de Dic";
    elPorcentaje.value = "7";
    state.recibos = [
      {
        correlativo: 45,
        fecha_cobro: "08/12/2026",
        cliente: "Noe Tol Macario",
        documentos: "10*177",
        pagos: [
          {
            monto: 25508.8,
            forma_pago: "Efectivo",
            destino: "",
            numero_documento: "",
            fecha_deposito: "",
          },
        ],
      },
      {
        correlativo: 46,
        fecha_cobro: "08/12/2026",
        cliente: "Hector Garcia",
        documentos: "10*108 - 10*206",
        pagos: [
          {
            monto: 44541,
            forma_pago: "Efectivo",
            destino: "",
            numero_documento: "",
            fecha_deposito: "",
          },
        ],
      },
      {
        correlativo: 47,
        fecha_cobro: "09/12/2026",
        cliente: "Gloria Rodas",
        documentos: "11*55",
        pagos: [
          {
            monto: 12605.6,
            forma_pago: "Transferencia",
            banco: "BI",
            destino: "SA",
            numero_documento: "58557503",
            fecha_deposito: "09/12/2026",
          },
        ],
      },
      {
        correlativo: 48,
        fecha_cobro: "09/12/2026",
        cliente: "Rony Carrillo",
        documentos: "10*186 - 10*41",
        pagos: [
          {
            monto: 21943.2,
            forma_pago: "Efectivo",
            banco: "",
            destino: "",
            numero_documento: "",
            fecha_deposito: "",
          },
        ],
      },
      {
        correlativo: 49,
        fecha_cobro: "09/12/2026",
        cliente: "Distribuidora La Palma",
        documentos: "11*70",
        pagos: [
          {
            monto: 18400,
            forma_pago: "Cheque",
            banco: "GYT",
            destino: "SA",
            numero_documento: "40012988",
            fecha_deposito: "09/12/2026",
          },
        ],
      },
      {
        correlativo: 106,
        fecha_cobro: "09/12/2026",
        cliente: "Carlos Pelico",
        documentos: "10*212",
        pagos: [
          {
            monto: 15000,
            forma_pago: "Deposito",
            banco: "Banrural",
            destino: "KM",
            numero_documento: "11363560",
            fecha_deposito: "08/12/2026",
          },
          {
            monto: 8500,
            forma_pago: "Deposito",
            banco: "BI",
            destino: "SA",
            numero_documento: "11417443",
            fecha_deposito: "08/12/2026",
          },
        ],
      },
      {
        correlativo: 108,
        fecha_cobro: "10/12/2026",
        cliente: "Juan Carl Gonzalez",
        documentos: "10*154",
        pagos: [
          {
            monto: 16000,
            forma_pago: "Efectivo",
            destino: "",
            numero_documento: "",
            fecha_deposito: "",
          },
        ],
      },
      {
        correlativo: 112,
        fecha_cobro: "10/12/2026",
        cliente: "Tony Ramos",
        documentos: "10*130",
        pagos: [
          {
            monto: 22000,
            forma_pago: "Efectivo",
            destino: "",
            numero_documento: "",
            fecha_deposito: "",
          },
        ],
      },
    ];
    state.boletas_deposito = [
      {
        cantidad_boletas: 1,
        monto: 20000,
        banco_cuenta: "Banrural",
        correlativo: "50516501",
        destino: "KM",
        fecha_deposito: "10/12/2026",
      },
      {
        cantidad_boletas: 1,
        monto: 20000,
        banco_cuenta: "Banrural",
        correlativo: "50516502",
        destino: "KM",
        fecha_deposito: "10/12/2026",
      },
      {
        cantidad_boletas: 1,
        monto: 20000,
        banco_cuenta: "Banrural",
        correlativo: "50516503",
        destino: "KM",
        fecha_deposito: "11/12/2026",
      },
      {
        cantidad_boletas: 1,
        monto: 10000,
        banco_cuenta: "Banrural",
        correlativo: "50516504",
        destino: "KM",
        fecha_deposito: "11/12/2026",
      },
      {
        cantidad_boletas: 1,
        monto: 20000,
        banco_cuenta: "BI",
        correlativo: "73914249",
        destino: "KM",
        fecha_deposito: "11/12/2026",
      },
      {
        cantidad_boletas: 1,
        monto: 10000,
        banco_cuenta: "BI",
        correlativo: "73914250",
        destino: "KM",
        fecha_deposito: "12/12/2026",
      },
      {
        cantidad_boletas: 1,
        monto: 10000,
        banco_cuenta: "GYT",
        correlativo: "50516505",
        destino: "KM",
        fecha_deposito: "12/12/2026",
      },
    ];
    state.lastGenerated = null;
    elResultStrip.classList.add("hidden");
    elResultStripB.classList.add("hidden");
    renderTable();
    renderBoletasTable();
    resetForm();
    resetBoletaForm();
    await saveDraftToServer();
  });

  elBtnClear.addEventListener("click", async () => {
    if (
      (state.recibos.length > 0 || state.boletas_deposito.length > 0) &&
      !confirm("Se borraran todos los recibos y boletas guardadas. Deseas continuar?")
    ) {
      return;
    }
    state.recibos = [];
    state.boletas_deposito = [];
    state.lastGenerated = null;
    elPeriodo.value = getCurrentWeekPeriod();
    elResultStrip.classList.add("hidden");
    elResultStripB.classList.add("hidden");
    renderTable();
    renderBoletasTable();
    resetForm();
    resetBoletaForm(false);
    await saveDraftToServer();
  });

  [elEmpresa, elPeriodo, elPorcentaje].forEach((el) => {
    el.addEventListener("input", () => {
      renderBoletasTable();
      scheduleDraftSave();
    });
  });

  // Inicializacion
  (async () => {
    elFechaCobro.value = todayDMY();
    elBFecha.value = todayDMY();
    await loadDraftFromServer();
    renderTable();
    renderBoletasTable();
    resetForm();
    resetBoletaForm();
    refreshHealth();

    // Latido ligero y senal de cierre para modo ejecutable
    setInterval(() => {
      fetch("/api/ping", { method: "POST" }).catch(() => {});
    }, 5000);
    window.addEventListener("pagehide", () => {
      if (navigator.sendBeacon) {
        navigator.sendBeacon("/api/cerrar");
      }
    });
  })();
})();
