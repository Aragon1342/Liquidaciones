(() => {
  "use strict";

  const DRAFT_CACHE_KEY = "liquidaciones_draft_v3";
  const PREV_CACHE_KEYS = ["liquidaciones_draft_v2", "liquidaciones_draft_v1"];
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

  let tabCounter = 1;

  function createEmptyTab(id = null, withCurrentWeek = true) {
    const tabId = id || `liq-${Date.now()}-${tabCounter++}`;
    return {
      id: tabId,
      empresa: "",
      periodo: withCurrentWeek ? getCurrentWeekPeriod() : "",
      porcentaje_comision: 7,
      recibos: [],
      editingIndex: -1,
      filterText: "",
      lastGenerated: null,
      lastResult: null,
    };
  }

  const state = {
    liquidaciones: [],
    activeTabId: null,
    saveTimer: null,
  };

  function getActiveTab() {
    let tab = state.liquidaciones.find((t) => t.id === state.activeTabId);
    if (!tab) {
      if (state.liquidaciones.length === 0) {
        const fresh = createEmptyTab("liq-1", true);
        state.liquidaciones.push(fresh);
      }
      tab = state.liquidaciones[0];
      state.activeTabId = tab.id;
    }
    return tab;
  }

  // Referencias DOM
  const elEmpresa = document.getElementById("empresa");
  const elPeriodo = document.getElementById("periodo");
  const elPorcentaje = document.getElementById("porcentaje");
  const elSaveStatus = document.getElementById("save-status");
  const elBtnClear = document.getElementById("btn-clear");

  const elTabsList = document.getElementById("tabs-list");
  const elBtnNewTab = document.getElementById("btn-new-tab");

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
  const elBtnMasterMain = document.getElementById("btn-master-main");
  const elMasterFileInput = document.getElementById("master-file-input");
  const elGenerateError = document.getElementById("generate-error");
  const elGenerateSuccess = document.getElementById("generate-success");
  const elResultStrip = document.getElementById("result-strip");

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
    const startOffset = (firstDay.getDay() + 6) % 7;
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

  function isAnticipo(docStr) {
    return String(docStr || "").trim().toUpperCase() === "ANTICIPO";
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

  function showSuccess(msg) {
    if (!msg) {
      elGenerateSuccess.textContent = "";
      elGenerateSuccess.classList.add("hidden");
    } else {
      elGenerateSuccess.textContent = msg;
      elGenerateSuccess.classList.remove("hidden");
    }
  }

  function setSaveStatus(text, tone = "") {
    elSaveStatus.textContent = text;
    elSaveStatus.classList.remove("saved", "error");
    if (tone) elSaveStatus.classList.add(tone);
  }

  // --- Normalizacion ---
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

  function normalizeTabFromServer(raw, idx) {
    const recibos = Array.isArray(raw.recibos) ? raw.recibos.map(normalizeReciboDates) : [];
    const pctRaw = raw.porcentaje_comision !== undefined ? raw.porcentaje_comision : raw.porcentaje;
    const pct = pctRaw !== undefined && pctRaw !== "" && pctRaw !== null ? pctRaw : 7;
    return {
      id: String(raw.id || `liq-${idx}`),
      empresa: String(raw.empresa || ""),
      periodo: String(raw.periodo || ""),
      porcentaje_comision: pct,
      recibos,
      editingIndex: -1,
      filterText: "",
      lastGenerated: null,
      lastResult: null,
    };
  }

  // --- Persistencia multipestana en disco (/api/borrador) ---
  function buildDraftPayload() {
    return {
      version: 2,
      active_tab_id: state.activeTabId,
      liquidaciones: state.liquidaciones.map((t) => ({
        id: t.id,
        empresa: t.empresa,
        periodo: t.periodo,
        porcentaje_comision: parseFloat(t.porcentaje_comision || "7") || 0,
        recibos: t.recibos,
      })),
    };
  }

  function buildActiveLiquidacionPayload() {
    const tab = getActiveTab();
    return {
      empresa: tab.empresa.trim(),
      periodo: tab.periodo.trim(),
      porcentaje_comision: parseFloat(tab.porcentaje_comision || "7"),
      recibos: tab.recibos,
    };
  }

  function saveLocalMirror(payload) {
    try {
      localStorage.setItem(DRAFT_CACHE_KEY, JSON.stringify(payload));
    } catch (_) {
      // Sin accion si localStorage no esta disponible
    }
  }

  function clearLocalMirror() {
    try {
      localStorage.removeItem(DRAFT_CACHE_KEY);
      PREV_CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
    } catch (_) {
      // Sin accion
    }
  }

  function readLocalMirror() {
    for (const key of [DRAFT_CACHE_KEY, ...PREV_CACHE_KEYS]) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object") continue;

        if (Array.isArray(parsed.liquidaciones) && parsed.liquidaciones.length > 0) {
          const hasAny = parsed.liquidaciones.some(
            (t) =>
              (Array.isArray(t.recibos) && t.recibos.length > 0) ||
              (t.empresa && String(t.empresa).trim() !== "")
          );
          if (hasAny) return parsed;
        }

        const recibos = Array.isArray(parsed.recibos) ? parsed.recibos : [];
        if (recibos.length > 0) {
          return {
            version: 2,
            active_tab_id: "liq-1",
            liquidaciones: [
              {
                id: "liq-1",
                empresa: parsed.empresa || "",
                periodo: parsed.periodo || "",
                porcentaje_comision:
                  parsed.porcentaje_comision !== undefined
                    ? parsed.porcentaje_comision
                    : parsed.porcentaje,
                recibos,
              },
            ],
          };
        }
      } catch (_) {
        continue;
      }
    }
    return null;
  }

  async function saveDraftToServer() {
    const payload = buildDraftPayload();
    saveLocalMirror(payload);
    setSaveStatus("Guardando...");
    try {
      const res = await fetch("/api/borrador", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Error al guardar");
      }
      setSaveStatus("Progreso guardado", "saved");
      if (data.ruta) {
        elSaveStatus.title = `Archivo de respaldo: ${data.ruta}`;
      }
    } catch (_) {
      setSaveStatus("Error al guardar", "error");
    }
  }

  function scheduleDraftSave() {
    saveLocalMirror(buildDraftPayload());
    if (state.saveTimer) clearTimeout(state.saveTimer);
    setSaveStatus("Pendiente...");
    state.saveTimer = setTimeout(() => {
      state.saveTimer = null;
      saveDraftToServer();
    }, 300);
  }

  function applyDraftData(data) {
    if (Array.isArray(data.liquidaciones) && data.liquidaciones.length > 0) {
      state.liquidaciones = data.liquidaciones.map((t, i) => normalizeTabFromServer(t, i + 1));
      const wanted = data.active_tab_id;
      state.activeTabId = state.liquidaciones.some((t) => t.id === wanted)
        ? wanted
        : state.liquidaciones[0].id;
    } else {
      const single = normalizeTabFromServer(data, 1);
      state.liquidaciones = [single];
      state.activeTabId = single.id;
    }
    tabCounter = state.liquidaciones.length + 1;
  }

  async function loadDraftFromServer() {
    try {
      const res = await fetch("/api/borrador", { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      applyDraftData(data);

      const hasServerContent = state.liquidaciones.some(
        (t) => t.recibos.length > 0 || t.empresa.trim() !== ""
      );
      if (hasServerContent) {
        saveLocalMirror(buildDraftPayload());
        setSaveStatus("Progreso guardado", "saved");
        return;
      }

      const mirror = readLocalMirror();
      if (mirror) {
        applyDraftData(mirror);
        await saveDraftToServer();
        return;
      }

      const tab = getActiveTab();
      if (!tab.periodo.trim()) {
        tab.periodo = getCurrentWeekPeriod();
      }

      if (data.ultima_actualizacion) {
        setSaveStatus("Progreso guardado", "saved");
      } else {
        setSaveStatus("Sin cambios");
      }
    } catch (_) {
      const mirror = readLocalMirror();
      if (mirror) {
        applyDraftData(mirror);
      } else {
        state.liquidaciones = [createEmptyTab("liq-1", true)];
        state.activeTabId = "liq-1";
      }
      setSaveStatus("Sin conexion al disco", "error");
    }
  }

  // --- Pestanas dinamicas de liquidaciones ---
  function getTabLabel(tab, index) {
    const emp = tab.empresa.trim();
    const per = tab.periodo.trim();
    if (emp && per) return `${emp} - ${per}`;
    if (emp) return emp;
    if (per) return `Liquidacion ${index + 1} (${per})`;
    return `Liquidacion ${index + 1}`;
  }

  function renderTabs() {
    elTabsList.innerHTML = "";
    state.liquidaciones.forEach((tab, idx) => {
      const btn = document.createElement("div");
      btn.className = "tab-btn" + (tab.id === state.activeTabId ? " active" : "");
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", tab.id === state.activeTabId ? "true" : "false");

      const labelText = getTabLabel(tab, idx);
      btn.title = labelText;

      const labelSpan = document.createElement("span");
      labelSpan.className = "tab-label";
      labelSpan.textContent = labelText;
      btn.appendChild(labelSpan);

      const countSpan = document.createElement("span");
      countSpan.className = "tab-count";
      countSpan.textContent = String(tab.recibos.length);
      btn.appendChild(countSpan);

      if (state.liquidaciones.length > 1) {
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "tab-close";
        closeBtn.textContent = "x";
        closeBtn.title = "Cerrar esta liquidacion";
        closeBtn.setAttribute("aria-label", "Cerrar esta liquidacion");
        closeBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          await closeTab(tab.id);
        });
        btn.appendChild(closeBtn);
      }

      btn.addEventListener("click", () => {
        if (tab.id !== state.activeTabId) {
          switchToTab(tab.id);
        }
      });

      elTabsList.appendChild(btn);
    });
  }

  function syncTopInputsFromActiveTab() {
    const tab = getActiveTab();
    elEmpresa.value = tab.empresa;
    elPeriodo.value = tab.periodo;
    elPorcentaje.value = tab.porcentaje_comision;
    elSearchInput.value = tab.filterText || "";
  }

  function switchToTab(tabId) {
    state.activeTabId = tabId;
    closeCalendar();
    showError(elGenerateError, "");
    showSuccess("");
    syncTopInputsFromActiveTab();
    renderTabs();
    renderTable();
    resetForm();
    restoreResultStrip();
    scheduleDraftSave();
  }

  async function addNewTab() {
    const newTab = createEmptyTab(null, true);
    state.liquidaciones.push(newTab);
    state.activeTabId = newTab.id;
    closeCalendar();
    showError(elGenerateError, "");
    showSuccess("");
    syncTopInputsFromActiveTab();
    renderTabs();
    renderTable();
    resetForm();
    restoreResultStrip();
    elEmpresa.focus();
    await saveDraftToServer();
  }

  async function closeTab(tabId) {
    if (state.liquidaciones.length <= 1) return;
    const idx = state.liquidaciones.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const target = state.liquidaciones[idx];
    if (
      target.recibos.length > 0 &&
      !confirm(`Se cerrara y borrara esta liquidacion (${target.recibos.length} recibo(s)). Deseas continuar?`)
    ) {
      return;
    }
    state.liquidaciones.splice(idx, 1);
    if (state.activeTabId === tabId) {
      const next = state.liquidaciones[Math.max(0, idx - 1)];
      state.activeTabId = next.id;
    }
    showError(elGenerateError, "");
    showSuccess("");
    syncTopInputsFromActiveTab();
    renderTabs();
    renderTable();
    resetForm();
    restoreResultStrip();
    await saveDraftToServer();
  }

  function suggestNextCorrelativo() {
    const tab = getActiveTab();
    if (tab.recibos.length === 0) return "";
    const last = tab.recibos[tab.recibos.length - 1];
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
    const tab = getActiveTab();
    tab.editingIndex = -1;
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

    // Documentos cancelados es opcional (si queda vacio se mostrara "-")
    const documentos = elDocumentos.value.trim();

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

  // --- Renderizado de tabla con filtro ---
  function renderTable() {
    const tab = getActiveTab();
    elTbody.innerHTML = "";
    const totalRecibos = tab.recibos.length;
    let totalPagos = 0;
    let totalCapturado = 0;

    tab.recibos.forEach((r) => {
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
    elBtnMasterMain.disabled = totalRecibos === 0;

    if (totalRecibos === 0) {
      elTbody.innerHTML =
        '<tr class="empty-row"><td colspan="11">No hay recibos registrados. Ingrese el primero en el panel izquierdo.</td></tr>';
      return;
    }

    const q = (tab.filterText || "").trim().toLowerCase();
    const visible = [];
    tab.recibos.forEach((recibo, rIdx) => {
      if (!q) {
        visible.push({ recibo, rIdx });
        return;
      }
      const match =
        String(recibo.correlativo).includes(q) ||
        recibo.cliente.toLowerCase().includes(q) ||
        (recibo.documentos || "").toLowerCase().includes(q) ||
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
      const docVal = recibo.documentos && recibo.documentos.trim() ? recibo.documentos.trim() : "-";
      const docCls = isAnticipo(docVal) ? ' class="cell-anticipo"' : (docVal === "-" ? ' class="col-center"' : "");

      recibo.pagos.forEach((pago, pIdx) => {
        const tr = document.createElement("tr");
        if (altClass) tr.className = altClass;

        let html = "";
        if (pIdx === 0) {
          html += `
            <td class="col-center" rowspan="${rowSpan}">${escapeHtml(recibo.correlativo)}</td>
            <td class="col-center" rowspan="${rowSpan}">${escapeHtml(isoToDMY(recibo.fecha_cobro))}</td>
            <td rowspan="${rowSpan}">${escapeHtml(recibo.cliente)}</td>
            <td${docCls} rowspan="${rowSpan}">${escapeHtml(docVal)}</td>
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
    const tab = getActiveTab();
    const r = tab.recibos[idx];
    if (!r) return;
    tab.editingIndex = idx;
    elFormTitle.textContent = `Editando recibo #${r.correlativo}`;
    elEditBadge.classList.remove("hidden");
    elBtnSubmit.textContent = "Guardar cambios";
    elBtnCancelEdit.classList.remove("hidden");

    elCorrelativo.value = r.correlativo;
    elFechaCobro.value = isoToDMY(r.fecha_cobro);
    elCliente.value = r.cliente;
    elDocumentos.value = r.documentos || "";

    elPagosContainer.innerHTML = "";
    r.pagos.forEach((p) => createPagoCard(p));
    showError(elFormError, "");
    elCorrelativo.focus();
  }

  function restoreResultStrip() {
    const tab = getActiveTab();
    if (!tab.lastResult) {
      elResultStrip.classList.add("hidden");
      return;
    }
    renderResult(tab.lastResult, false);
  }

  function renderResult(data, saveToTab = true) {
    const tab = getActiveTab();
    if (saveToTab) {
      tab.lastResult = data;
      tab.lastGenerated = data.archivos;
    }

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
      lblDep.textContent = "Total Efectivo";
      valDep.textContent = formatQ(r.total_a_depositar);
      noteDep.textContent = `Archivo listo: ${data.archivos.excel.nombre.replace(/\.xlsx$/i, "")}`;
    } else {
      lblDep.textContent = "Total Efectivo";
      valDep.textContent = formatQ(0);
      noteDep.textContent = `Comision pendiente a favor del vendedor: ${formatQ(r.saldo_comision_pendiente)}.`;
    }

    const linkExcel = document.getElementById("link-excel");
    const linkPdf = document.getElementById("link-pdf");
    linkExcel.href = data.archivos.excel.url;
    linkExcel.setAttribute("download", data.archivos.excel.nombre);
    linkPdf.href = data.archivos.pdf.url;
    linkPdf.setAttribute("download", data.archivos.pdf.nombre);

    elResultStrip.classList.remove("hidden");
  }

  async function saveGeneratedFile(kind) {
    const tab = getActiveTab();
    const fileInfo = tab.lastGenerated && tab.lastGenerated[kind];
    if (!fileInfo) return;

    const noteDep = document.getElementById("kpi-depositar-note");
    const linkEl = document.getElementById(kind === "excel" ? "link-excel" : "link-pdf");
    const prevText = linkEl.textContent;
    showError(elGenerateError, "");
    showSuccess("");
    linkEl.style.pointerEvents = "none";
    linkEl.textContent = "Guardando...";

    let useFallback = false;
    try {
      const res = await fetch("/api/guardar-archivo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          archivo: fileInfo.nombre,
          tipo: kind,
        }),
      });
      if (res.status === 501) {
        useFallback = true;
      } else {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "No se pudo guardar el archivo.");
        }
        if (data.cancelado) {
          return;
        }
        const msg = data.abierto
          ? `Archivo guardado y abierto: ${data.nombre}`
          : `Archivo guardado: ${data.nombre}${data.aviso_abrir ? ` (${data.aviso_abrir})` : ""}`;
        noteDep.textContent = msg;
        showSuccess(msg);
        return;
      }
    } catch (err) {
      showError(elGenerateError, err.message || "No se pudo guardar el archivo.");
      return;
    } finally {
      linkEl.style.pointerEvents = "";
      linkEl.textContent = prevText;
    }

    if (!useFallback) return;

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
        showSuccess(msg);
      } catch (err) {
        if (err && err.name === "AbortError") {
          return;
        }
        showError(elGenerateError, err.message || "No se pudo guardar el archivo.");
      }
      return;
    }

    const a = document.createElement("a");
    a.href = fileInfo.url;
    a.download = fileInfo.nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // --- Archivo maestro de Excel (.xlsx) ---
  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToUint8Array(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  async function processMasterFile(arrayBuffer, fileName, fileHandle) {
    const noteDep = document.getElementById("kpi-depositar-note");
    const prevMain = elBtnMasterMain.textContent;
    elBtnMasterMain.disabled = true;
    elBtnMasterMain.textContent = "Agregando...";
    showError(elGenerateError, "");
    showSuccess("");

    try {
      const res = await fetch("/api/agregar-maestro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre_archivo: fileName,
          archivo_base64: arrayBufferToBase64(arrayBuffer),
          liquidacion: buildActiveLiquidacionPayload(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "No se pudo actualizar el archivo maestro.");
      }

      const updatedBytes = base64ToUint8Array(data.archivo_base64);
      const blob = new Blob([updatedBytes], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });

      if (fileHandle && typeof fileHandle.createWritable === "function") {
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = data.nombre_archivo || fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }

      const msg = `Hoja "${data.hoja}" agregada en ${fileName}`;
      if (getActiveTab().lastResult) {
        noteDep.textContent = msg;
      }
      showSuccess(msg);
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      showError(elGenerateError, err.message || "Error al actualizar el archivo maestro.");
    } finally {
      elBtnMasterMain.disabled = getActiveTab().recibos.length === 0;
      elBtnMasterMain.textContent = prevMain;
    }
  }

  async function appendToMasterWorkbook() {
    const tab = getActiveTab();
    if (tab.recibos.length === 0) {
      showError(elGenerateError, "Debe ingresar al menos un recibo antes de agregar al archivo maestro.");
      return;
    }

    const noteDep = document.getElementById("kpi-depositar-note");
    const prevMain = elBtnMasterMain.textContent;
    elBtnMasterMain.disabled = true;
    elBtnMasterMain.textContent = "Agregando...";
    showError(elGenerateError, "");
    showSuccess("");

    let useFallback = false;
    try {
      const res = await fetch("/api/agregar-maestro-nativo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          liquidacion: buildActiveLiquidacionPayload(),
        }),
      });
      if (res.status === 501) {
        useFallback = true;
      } else {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "No se pudo actualizar el archivo maestro.");
        }
        if (data.cancelado) {
          return;
        }
        const msg = data.abierto
          ? `Hoja "${data.hoja}" agregada y abierta en ${data.nombre_archivo}`
          : `Hoja "${data.hoja}" agregada en ${data.nombre_archivo}${data.aviso_abrir ? ` (${data.aviso_abrir})` : ""}`;
        if (getActiveTab().lastResult) {
          noteDep.textContent = msg;
        }
        showSuccess(msg);
        return;
      }
    } catch (err) {
      showError(elGenerateError, err.message || "Error al actualizar el archivo maestro.");
      return;
    } finally {
      elBtnMasterMain.disabled = getActiveTab().recibos.length === 0;
      elBtnMasterMain.textContent = prevMain;
    }

    if (!useFallback) return;

    if (typeof window.showOpenFilePicker === "function") {
      try {
        const [handle] = await window.showOpenFilePicker({
          multiple: false,
          types: [
            {
              description: "Archivo maestro de Excel",
              accept: {
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
              },
            },
          ],
        });
        const file = await handle.getFile();
        const buffer = await file.arrayBuffer();
        await processMasterFile(buffer, file.name, handle);
      } catch (err) {
        if (err && err.name === "AbortError") {
          return;
        }
        showError(elGenerateError, err.message || "No se pudo abrir el archivo maestro.");
      }
      return;
    }

    elMasterFileInput.value = "";
    elMasterFileInput.click();
  }

  async function runGenerate() {
    const tab = getActiveTab();
    showError(elGenerateError, "");
    showSuccess("");
    elBtnGenerar.disabled = true;
    const prevText = elBtnGenerar.textContent;
    elBtnGenerar.textContent = "Generando...";

    try {
      const res = await fetch("/api/generar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildActiveLiquidacionPayload()),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "No se pudo generar la liquidacion.");
      }
      renderResult(data, true);
    } catch (err) {
      showError(elGenerateError, err.message);
    } finally {
      elBtnGenerar.disabled = tab.recibos.length === 0;
      elBtnGenerar.textContent = prevText;
    }
  }

  async function refreshHealth() {
    try {
      const res = await fetch("/api/salud", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.ruta_borrador) {
        elSaveStatus.title = `Archivo de respaldo: ${data.ruta_borrador}`;
      }
    } catch (_) {
      // Sin accion
    }
  }

  // --- Eventos ---
  attachDateMask(elFechaCobro);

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

  elBtnNewTab.addEventListener("click", addNewTab);

  elForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const tab = getActiveTab();
      const recibo = collectFormRecibo();
      if (tab.editingIndex >= 0) {
        tab.recibos[tab.editingIndex] = recibo;
      } else {
        tab.recibos.push(recibo);
      }
      renderTabs();
      renderTable();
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
    getActiveTab().filterText = elSearchInput.value;
    renderTable();
  });

  elTbody.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const tab = getActiveTab();
    const idx = parseInt(btn.dataset.idx, 10);
    if (btn.dataset.action === "edit") {
      startEdit(idx);
    } else if (btn.dataset.action === "delete") {
      tab.recibos.splice(idx, 1);
      if (tab.editingIndex === idx) resetForm();
      renderTabs();
      renderTable();
      await saveDraftToServer();
    }
  });

  elBtnGenerar.addEventListener("click", runGenerate);
  elBtnMasterMain.addEventListener("click", appendToMasterWorkbook);

  elMasterFileInput.addEventListener("change", async () => {
    const file = elMasterFileInput.files && elMasterFileInput.files[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await processMasterFile(buffer, file.name, null);
  });

  document.getElementById("link-excel").addEventListener("click", (e) => {
    e.preventDefault();
    saveGeneratedFile("excel");
  });

  document.getElementById("link-pdf").addEventListener("click", (e) => {
    e.preventDefault();
    saveGeneratedFile("pdf");
  });

  elBtnClear.addEventListener("click", async () => {
    const tab = getActiveTab();
    if (
      tab.recibos.length > 0 &&
      !confirm("Se borraran todos los recibos de esta pestana. Deseas continuar?")
    ) {
      return;
    }
    tab.recibos = [];
    tab.empresa = "";
    tab.periodo = getCurrentWeekPeriod();
    tab.porcentaje_comision = 7;
    tab.lastGenerated = null;
    tab.lastResult = null;
    if (state.liquidaciones.length === 1) {
      clearLocalMirror();
    }
    showError(elGenerateError, "");
    showSuccess("");
    syncTopInputsFromActiveTab();
    renderTabs();
    renderTable();
    resetForm();
    restoreResultStrip();
    await saveDraftToServer();
  });

  [
    [elEmpresa, "empresa"],
    [elPeriodo, "periodo"],
    [elPorcentaje, "porcentaje_comision"],
  ].forEach(([el, key]) => {
    el.addEventListener("input", () => {
      const tab = getActiveTab();
      tab[key] = el.value;
      renderTabs();
      scheduleDraftSave();
    });
  });

  // Inicializacion
  (async () => {
    elFechaCobro.value = todayDMY();
    await loadDraftFromServer();
    syncTopInputsFromActiveTab();
    renderTabs();
    renderTable();
    resetForm();
    restoreResultStrip();
    refreshHealth();

    // Latido ligero, guardado inmediato y senal de cierre para modo ejecutable
    setInterval(() => {
      fetch("/api/ping", { method: "POST" }).catch(() => {});
    }, 5000);

    let closingSent = false;
    function flushAndSignalClose() {
      const payload = buildDraftPayload();
      saveLocalMirror(payload);
      if (navigator.sendBeacon) {
        const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
        navigator.sendBeacon("/api/borrador", blob);
        if (!closingSent) {
          closingSent = true;
          navigator.sendBeacon("/api/cerrar");
        }
      }
    }
    window.addEventListener("beforeunload", flushAndSignalClose);
    window.addEventListener("pagehide", flushAndSignalClose);
  })();
})();
