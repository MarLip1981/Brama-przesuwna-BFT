/* Brama przesuwna BFT — native Web Components, no Lit dependency. */
(() => {
const registerBramaCard = () => {
const ROLES = {
  status: { label: "Stan bramy", domains: ["sensor"], test: /dokladny stan bramy|dokladny stan|stan bramy|gate status/i },
  position: { label: "Pozycja bramy", domains: ["sensor"], test: /pozycja bramy|pozycja|position/i },
  main_button: { label: "Sterowanie bramą", domains: ["button"], test: /otworz zamknij brame|otworz zamknij|sterowanie brama|gate/i },
  pedestrian_button: { label: "Sterowanie częściowym otwarciem (P2)", domains: ["button"], test: /otworz jako furtke|furtk|pedestrian/i },
  photocell: { label: "Fotokomórka — wykrywanie przeszkody", domains: ["binary_sensor"], test: /fotokomorka.*przeszkoda|fotokomorka|photocell/i },
  manual_lock: { label: "Blokada zamknięcia — przekaźnik P3", domains: ["switch"], test: /blokada zamkniecia|relay 3|rele 3|przekaznik 3/i },
  pillar_button_lock: { label: "Blokada przycisku częściowego otwarcia na słupku", domains: ["switch"], test: /blokada przycisku furtki na slupku|blokada przycisku slupka/i },
  gate_button_event: { label: "Ostatnie naciśnięcie przycisku bramy", domains: ["sensor"], test: /ostatnie nacisniecie przycisku bramy|zdarzenie przycisku bramy/i },
  wicket_button_event: { label: "Ostatnie naciśnięcie przycisku częściowego otwarcia", domains: ["sensor"], test: /ostatnie nacisniecie przycisku furtki|zdarzenie przycisku furtki/i },
  pillar_button_event: { label: "Ostatnie naciśnięcie przycisku słupka", domains: ["sensor"], test: /ostatnie nacisniecie przycisku slupka|zdarzenie przycisku slupka/i },
  pillar_button_input: { label: "Fizyczny przycisk słupka", domains: ["binary_sensor"], test: /przycisk furtki na slupku|przycisk slupka/i },
  entrance_lighting: { label: "Oświetlenie wjazdu — przekaźnik 4", domains: ["switch", "light"], test: /oswietlenie|przekaznik 4|relay 4|rele 4/i },
};
const MODE_ENTITY = "binary_sensor.brama_przesuwna_bft_tryb_furtki";
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const normalize = (value) => String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

class BramaPrzesuwnaBFTCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = null;
    this._hass = null;
    this._holdTimer = null;
    this._holdFired = false;
    this._mainHoldTimer = null;
    this._mainHoldFired = false;
    this._suppressMainClick = false;
    this._mainPointerStart = null;
    this._mainPointerMoved = false;
    this._auxHoldTimer = null;
    this._auxHoldFired = false;
    this._suppressAuxClick = false;
    this._auxPointerStart = null;
    this._auxPointerMoved = false;
    this._pillarLockState = null;
    this._pendingPillarLockFlash = null;
    this._pillarEventState = null;
    this._pillarInputState = null;
    this._pendingPillarPressFlash = null;
  }
  setConfig(config) {
    this._config = {
      name: config.name || "Brama wjazdowa",
      radio: { ...(config.radio || {}) },
      status_entity: config.status_entity || "",
      position_entity: config.position_entity || "",
      main_button: config.main_button || "",
      pedestrian_button: config.pedestrian_button || "",
      lamp_mode: config.lamp_mode || "integration",
      // Card-level overrides; "integration" follows the integration settings.
      pedestrian_mode: config.pedestrian_mode || "integration",
      entrance_lighting: config.entrance_lighting || "integration",
      opening_direction: config.opening_direction || "integration",
    };
    this._render();
  }
  set hass(value) {
    const previous = this._pillarLockState;
    this._hass = value;
    const lockState = this._state(this._entity("pillar_button_lock"));
    if ((previous === "on" || previous === "off") &&
        (lockState === "on" || lockState === "off") &&
        previous !== lockState) {
      this._pendingPillarLockFlash = lockState;
    }
    this._pillarLockState = lockState === "on" || lockState === "off" ? lockState : null;
    const pillarInputState = this._state(this._entity("pillar_button_input"));
    if (this._pillarInputState === "off" && pillarInputState === "on") {
      this._pendingPillarPressFlash = lockState === "on" ? "blocked" :
        lockState === "off" ? "accepted" : null;
    }
    if (pillarInputState === "on" || pillarInputState === "off") {
      this._pillarInputState = pillarInputState;
    }
    const pillarEvent = this._state(this._entity("pillar_button_event"));
    if (!this._entity("pillar_button_input") &&
        this._pillarEventState !== null && pillarEvent && pillarEvent !== this._pillarEventState &&
        !["unknown", "unavailable"].includes(pillarEvent)) {
      this._pendingPillarPressFlash = /zablokowan/i.test(pillarEvent) ? "blocked" :
        /impuls furtki/i.test(pillarEvent) ? "accepted" : null;
    }
    if (pillarEvent && !["unknown", "unavailable"].includes(pillarEvent)) {
      this._pillarEventState = pillarEvent;
    }
    this._render();
  }
  get hass() { return this._hass; }
  getCardSize() { return 3; }
  _entity(role) {
    const legacyKey = ({status:"status_entity",position:"position_entity",main_button:"main_button",pedestrian_button:"pedestrian_button",photocell:"photocell_entity",manual_lock:"manual_lock_entity",pillar_button_lock:"pillar_button_lock_entity",entrance_lighting:"entrance_lighting_entity",gate_button_event:"gate_button_event_entity",wicket_button_event:"wicket_button_event_entity",pillar_button_event:"pillar_button_event_entity"})[role];
    // Prefer the integration's migrated light entity over a stale card-level switch mapping.
    if (role === "entrance_lighting") {
      const migrated = this._hass?.states?.[MODE_ENTITY]?.attributes?.entrance_lighting_entity || Object.keys(this._hass?.states || {}).map(id => this._hass.states[id]).find(state => state?.attributes?.entrance_lighting_entity?.startsWith("light."))?.attributes?.entrance_lighting_entity;
      if (migrated?.startsWith("light.")) return migrated;
    }
    return this._config?.radio?.[role] || this._config?.[legacyKey] ||
      this._hass?.states?.[MODE_ENTITY]?.attributes?.entities?.[role] ||
      (role === "photocell" ? Object.keys(this._hass?.states || {}).find(id =>
        id.startsWith("binary_sensor.") && /fotokomorka.*przeszkoda|fotokomorka|photocell/i.test(id)) :
       role === "manual_lock" ? Object.keys(this._hass?.states || {}).find(id => {
         const state = this._hass.states[id];
         return id.startsWith("switch.") && /blokada zamkniecia|relay 3|rele 3|przekaznik 3/i.test(
           normalize([id, state?.attributes?.friendly_name].join(" ")));
       }) :
       role === "pillar_button_lock" ? Object.keys(this._hass?.states || {}).find(id => {
         const state = this._hass.states[id];
         return id.startsWith("switch.") && /blokada przycisku furtki na slupku|blokada przycisku slupka/i.test(
           normalize([id, state?.attributes?.friendly_name].join(" ")));
       }) :
       role === "entrance_lighting" ? Object.keys(this._hass?.states || {}).find(id => {
         const state = this._hass.states[id];
         return (id.startsWith("switch.") || id.startsWith("light.")) && /oswietlenie|relay 4|rele 4|przekaznik 4/i.test(
           normalize([id, state?.attributes?.friendly_name].join(" ")));
       }) :
       role === "pillar_button_input" ?
         Object.keys(this._hass?.states || {}).find(id => {
           const state = this._hass.states[id];
           return id.startsWith("binary_sensor.") && ROLES[role].test.test(
             normalize([id, state?.attributes?.friendly_name].join(" ")));
         }) :
       role === "gate_button_event" || role === "wicket_button_event" || role === "pillar_button_event" ?
         Object.keys(this._hass?.states || {}).find(id => {
           const state = this._hass.states[id];
           return id.startsWith("sensor.") && ROLES[role].test.test(
             normalize([id, state?.attributes?.friendly_name].join(" ")));
         }) : "") || "";
  }
  _state(id) { return this._hass?.states?.[id]?.state; }
  _press(id) { if (id && this._hass) this._hass.callService("button", "press", { entity_id: id }); }
  _toggleSwitch(id) { if (id && this._hass) this._hass.callService("switch", "toggle", { entity_id: id }); }
  _toggleLighting(id) {
    if (!id || !this._hass) return;
    const domain = id.startsWith("light.") ? "light" : "switch";
    this._hass.callService(domain, "toggle", { entity_id: id });
  }
  _mainDown(event) {
    this._mainHoldFired = false;
    this._suppressMainClick = false;
    this._mainPointerMoved = false;
    this._mainPointerStart = { x: event.clientX, y: event.clientY };
    if (event?.currentTarget && event.pointerId !== undefined) {
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_) {}
    }
    clearTimeout(this._mainHoldTimer);
    const lockEntity = this._entity("manual_lock");
    if (!lockEntity) return;
    this._mainHoldTimer = setTimeout(() => {
      if (!this._mainPointerStart || this._mainPointerMoved) return;
      this._mainHoldFired = true;
      this._toggleSwitch(lockEntity);
    }, 2000);
  }
  _mainMove(event) {
    if (!this._mainPointerStart || this._mainPointerMoved) return;
    const dx = event.clientX - this._mainPointerStart.x;
    const dy = event.clientY - this._mainPointerStart.y;
    if (Math.hypot(dx, dy) > 12) {
      this._mainPointerMoved = true;
      clearTimeout(this._mainHoldTimer);
    }
  }
  _mainUp(event) {
    clearTimeout(this._mainHoldTimer);
    if (event?.type === "pointercancel") {
      this._mainHoldFired = false;
      this._mainPointerMoved = true;
      this._suppressMainClick = true;
    } else if (event?.type === "pointerup") {
      // Short actions are handled by the native click event. This keeps
      // pointer, touch and keyboard activation on one path and avoids duplicates.
      this._suppressMainClick = this._mainHoldFired || this._mainPointerMoved;
    }
    this._mainPointerStart = null;
  }
  // Long-pressing the HA wicket button toggles the software pillar-button lock,
  // matching the long-press action of the physical wall wicket button (GPIO17).
  _auxDown(event) {
    this._auxHoldFired = false;
    this._suppressAuxClick = false;
    this._auxPointerMoved = false;
    this._auxPointerStart = { x: event.clientX, y: event.clientY };
    if (event?.currentTarget && event.pointerId !== undefined) {
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_) {}
    }
    clearTimeout(this._auxHoldTimer);
    const lockEntity = this._entity("pillar_button_lock");
    if (!lockEntity) return;
    this._auxHoldTimer = setTimeout(() => {
      if (!this._auxPointerStart || this._auxPointerMoved) return;
      this._auxHoldFired = true;
      this._toggleSwitch(lockEntity);
    }, 2000);
  }
  _auxMove(event) {
    if (!this._auxPointerStart || this._auxPointerMoved) return;
    const dx = event.clientX - this._auxPointerStart.x;
    const dy = event.clientY - this._auxPointerStart.y;
    if (Math.hypot(dx, dy) > 12) {
      this._auxPointerMoved = true;
      clearTimeout(this._auxHoldTimer);
    }
  }
  _auxUp(event) {
    clearTimeout(this._auxHoldTimer);
    if (event?.type === "pointercancel") {
      this._auxHoldFired = false;
      this._auxPointerMoved = true;
      this._suppressAuxClick = true;
    } else if (event?.type === "pointerup") {
      this._suppressAuxClick = this._auxHoldFired || this._auxPointerMoved;
    }
    this._auxPointerStart = null;
  }
  _bindActionButtons(pedestrianEnabled) {
    const main = this.shadowRoot.querySelector(".main");
    if (main) {
      main.addEventListener("pointerdown", e => { if (e.isPrimary !== false && e.button === 0) this._mainDown(e); });
      main.addEventListener("pointermove", e => this._mainMove(e));
      for (const event of ["pointerup","pointercancel"]) main.addEventListener(event, e => this._mainUp(e));
      main.addEventListener("click", e => {
        if (e.detail !== 0 && this._suppressMainClick) {
          this._suppressMainClick = false;
          e.preventDefault();
          return;
        }
        this._suppressMainClick = false;
        this._mainHoldFired = false;
        this._press(this._entity("main_button"));
      });
    }
    if (pedestrianEnabled) {
      const button = this.shadowRoot.querySelector(".pedestrian");
      if (button) {
        // Short click always sends the same P2/P1 command. A 2 s hold
        // toggles only the software pillar lock and never operates P4.
        button.addEventListener("pointerdown", e => { if (e.isPrimary !== false && e.button === 0) this._auxDown(e); });
        button.addEventListener("pointermove", e => this._auxMove(e));
        for (const event of ["pointerup","pointercancel"]) {
          button.addEventListener(event, e => this._auxUp(e));
        }
        button.addEventListener("click", e => {
          if (e.detail !== 0 && this._suppressAuxClick) {
            this._suppressAuxClick = false;
            e.preventDefault();
            return;
          }
          this._suppressAuxClick = false;
          this._auxHoldFired = false;
          const status = this._state(this._entity("status")) || "";
          this._press(status === "Otwarta" ? this._entity("main_button") : this._entity("pedestrian_button"));
        });
      }
    }
  }
  _applyPillarPressFlash(pillarDot) {
    if (!pillarDot || !this._pendingPillarPressFlash) return;
    pillarDot.classList.remove("pillar-press-accepted", "pillar-press-blocked");
    void pillarDot.getBoundingClientRect();
    pillarDot.classList.add(this._pendingPillarPressFlash === "blocked"
      ? "pillar-press-blocked" : "pillar-press-accepted");
    this._pendingPillarPressFlash = null;
  }
  _moreInfo(id) {
    if (id) this.dispatchEvent(new CustomEvent("hass-more-info", {
      detail: { entityId: id }, bubbles: true, composed: true
    }));
  }
  _headerDown() {
    this._holdFired = false;
    clearTimeout(this._holdTimer);
    this._holdTimer = setTimeout(() => {
      this._holdFired = true;
      this._moreInfo(this._entity("position"));
    }, 600);
  }
  _headerUp() { clearTimeout(this._holdTimer); }
  _render() {
    if (!this._config) return;
    if (!this._hass) {
      this._renderPreview();
      return;
    }
    const mode = this._hass.states?.[MODE_ENTITY];
    const positionId = this._entity("position"), statusId = this._entity("status");
    const mainButton = this._entity("main_button"), pedestrianButton = this._entity("pedestrian_button");
    const photocellId = this._entity("photocell");
    const photocellDanger = this._state(photocellId) === "on";
    const manualLockId = this._entity("manual_lock");
    const manualLockActive = this._state(manualLockId) === "on";
    const entranceLightingId = this._entity("entrance_lighting");
    const entranceLightingActive = this._state(entranceLightingId) === "on";
    const pillarLockId = this._entity("pillar_button_lock");
    const pillarLockState = this._state(pillarLockId);
    const pillarLockActive = pillarLockState === "on";
    const gateButtonEvent = this._state(this._entity("gate_button_event"));
    const wicketButtonEvent = this._state(this._entity("wicket_button_event"));
    const eventLabel = value => {
      if (!value || ["unknown", "unavailable"].includes(value)) return "Brak danych";
      if (/dlug|dług/i.test(value)) return "Długie przytrzymanie";
      if (/krot|krót/i.test(value)) return "Krótkie naciśnięcie";
      return value;
    };
    const raw = this._state(positionId), n = Number(raw);
    const valid = raw !== undefined && !["unknown","unavailable"].includes(raw) && Number.isFinite(n);
    const pos = valid ? Math.max(0, Math.min(100, Math.round(n))) : 0;
    const status = this._state(statusId) || "Brak stanu";
    const moving = /otwieranie|zamykanie/i.test(status);
    const wicketOpen = status === "Otwarta furtka";
    const open = status === "Otwarta";
    const closed = /zamknięta/i.test(status);
    // STOP w środku drogi również oznacza fizycznie częściowo otwartą bramę.
    const stoppedPartial = status === "Zatrzymana" && valid && pos > 5 && pos < 95;
    let statusLabel = status;
    if (stoppedPartial) statusLabel = "● Zatrzymana — częściowo otwarta";
    else if (wicketOpen) statusLabel = "● Częściowo otwarta";
    else if (closed) statusLabel = "● Zamknięta";
    else if (open) statusLabel = "● Otwarta";
    else if (/otwieranie/i.test(status)) statusLabel = "● Otwieranie" + (valid ? " " + pos + "%" : "");
    else if (/zamykanie/i.test(status)) statusLabel = "● Zamykanie" + (valid ? " " + pos + "%" : "");
    else if (!status || ["unknown","unavailable","Brak stanu"].includes(status)) statusLabel = "Brak stanu";
    const direction = this._config.opening_direction === "integration"
      ? (mode?.attributes?.opening_direction || "right") : this._config.opening_direction;
    // Card settings can override integration defaults; "integration" follows configured options.
    const pedestrianSetting = this._config.pedestrian_mode || "integration";
    const pedestrianEnabled = (pedestrianSetting === "integration"
      ? mode?.state === "on" : pedestrianSetting === "on") && Boolean(pedestrianButton);
    const lightingSetting = this._config.entrance_lighting || "integration";
    const lightingEnabled = (lightingSetting === "integration"
      ? mode?.attributes?.entrance_lighting_enabled === true : lightingSetting === "on") && Boolean(entranceLightingId);
    const auxiliaryMode = pedestrianEnabled ? "pedestrian" : "none";
    const pillarLockAvailable = Boolean(pillarLockId);
    const manualLockAvailable = Boolean(manualLockId);
    const lightingAvailable = lightingEnabled;
    const actionConfigKey = auxiliaryMode;
    // Labels and actions follow the original YAML card state machine.
    const mainLabel = moving ? "Brama - STOP" :
      (open || wicketOpen) ? "Brama - Zamknij" :
      closed ? "Brama - Otwórz" : "Brama - Steruj";
    const pedestrianLabel = moving ? "Furtka - STOP" :
      (open || wicketOpen) ? "Furtka - Zamknij" :
      closed ? "Furtka - Otwórz" : "Furtka - Steruj";
    const auxiliaryMarkup = pedestrianEnabled
      ? `<button class="pedestrian"><ha-icon icon="mdi:walk"></ha-icon><span>${pedestrianLabel}</span></button>` : "";
    const controlsMarkup = (pillarLockAvailable || manualLockAvailable || lightingAvailable)
      ? `<div class="controls" style="grid-template-columns:repeat(${Number(pillarLockAvailable)+Number(manualLockAvailable)+Number(lightingAvailable)},minmax(0,1fr))">${pillarLockAvailable ? `<button class="pillar-lock"><ha-icon icon="mdi:shield-lock"></ha-icon><span>Blokada słupka: ${pillarLockState === "on" ? "WŁ." : pillarLockState === "off" ? "WYŁ." : "BRAK DANYCH"}</span></button>` : ""}${manualLockAvailable ? `<button class="manual-lock-toggle"><ha-icon icon="mdi:lock"></ha-icon><span>Blokada zamknięcia: ${manualLockActive ? "WŁ." : "WYŁ."}</span></button>` : ""}${lightingAvailable ? `<button class="lighting"><ha-icon icon="mdi:lightbulb"></ha-icon><span>Oświetlenie wjazdu: ${entranceLightingActive ? "WŁ." : "WYŁ."}</span></button>` : ""}</div>` : "";
    const closing = /zamykanie/i.test(status);
    const configuredLampMode = this._config.lamp_mode || "integration";
    const lampMode = configuredLampMode === "integration"
      ? (mode?.attributes?.lamp_mode || "auto") : configuredLampMode;
    // Wicket mode is a real partial opening of the sliding gate.
    const visualPos = pos;
    const shift = 1.9 * visualPos, lamp = moving || open || wicketOpen || stoppedPartial;
    const lampBlink = moving && (lampMode === "always_blink" ||
      (lampMode !== "no_blink" && closing));
    // The card is re-rendered on Home Assistant state updates. Keep the
    // beacon's 1-second blink cycle aligned to a stable clock phase.
    const lampBlinkPhase = (Date.now() % 1000) / 1000;
    const statusClass = moving ? "moving" : open ? "open" :
      (wicketOpen || stoppedPartial) ? "pedestrian-open" : closed ? "closed" : "";
    if (this.shadowRoot.querySelector(".gate-leaf")) {
      const statusNode = this.shadowRoot.querySelector(".status");
      statusNode.textContent = statusLabel;
      statusNode.className = "status " + statusClass;
      this.shadowRoot.querySelector(".gate-leaf").setAttribute("transform", "translate(" + shift + ",0)");
      const beacon = this.shadowRoot.querySelector(".beacon-emission");
      beacon.style.opacity = lamp ? "1" : "0";
      beacon.classList.toggle("beacon-blink", lampBlink);
      this.shadowRoot.querySelector(".main span").textContent = mainLabel;
      const actions = this.shadowRoot.querySelector(".actions");
      if (actions.dataset.auxiliaryMode !== actionConfigKey) {
        actions.innerHTML = `<button class="main"><ha-icon icon="mdi:gate"></ha-icon><span>${mainLabel}</span></button>${auxiliaryMarkup}`;
        actions.dataset.auxiliaryMode = actionConfigKey;
        this._bindActionButtons(pedestrianEnabled);
      }
      actions.style.gridTemplateColumns = auxiliaryMode === "none" ? "1fr" : "1fr 1fr";
      const mainLabelNode = actions.querySelector(".main span");
      if (mainLabelNode) mainLabelNode.textContent = mainLabel;
      const pedestrianLabelNode = actions.querySelector(".pedestrian span");
      if (pedestrianLabelNode) pedestrianLabelNode.textContent = pedestrianLabel;
      const pillarDot = this.shadowRoot.querySelector(".pillar-lock-dot");
      if (pillarDot) {
        pillarDot.setAttribute("fill", pillarLockState === "on" ? "#ed4545" : pillarLockState === "off" ? "#42c878" : "#89939a");
        pillarDot.setAttribute("aria-label", pillarLockState === "on" ? "Blokada przycisku słupka włączona" : pillarLockState === "off" ? "Blokada przycisku słupka wyłączona" : "Brak danych o blokadzie słupka");
        if (this._pendingPillarLockFlash) {
          pillarDot.classList.remove("pillar-lock-flash-fast", "pillar-lock-flash-slow");
          void pillarDot.getBoundingClientRect();
          pillarDot.classList.add(this._pendingPillarLockFlash === "on"
            ? "pillar-lock-flash-fast" : "pillar-lock-flash-slow");
          this._pendingPillarLockFlash = null;
        }
        this._applyPillarPressFlash(pillarDot);
      }
      const existingControls = this.shadowRoot.querySelector(".controls");
      if (controlsMarkup) {
        if (existingControls) existingControls.outerHTML = controlsMarkup;
        else actions.insertAdjacentHTML("afterend", controlsMarkup);
        this.shadowRoot.querySelector(".pillar-lock")?.addEventListener("click", () => this._toggleSwitch(this._entity("pillar_button_lock")));
        this.shadowRoot.querySelector(".manual-lock-toggle")?.addEventListener("click", () => this._toggleSwitch(this._entity("manual_lock")));
        this.shadowRoot.querySelector(".lighting")?.addEventListener("click", () => this._toggleLighting(this._entity("entrance_lighting")));
      } else if (existingControls) {
        existingControls.remove();
      }
      const lockButton = this.shadowRoot.querySelector(".pillar-lock span");
      if (lockButton) lockButton.textContent = `Blokada słupka: ${pillarLockState === "on" ? "WŁ." : pillarLockState === "off" ? "WYŁ." : "BRAK DANYCH"}`;
      const manualLockButton = this.shadowRoot.querySelector(".manual-lock-toggle span");
      if (manualLockButton) manualLockButton.textContent = `Blokada zamknięcia: ${manualLockActive ? "WŁ." : manualLockId && this._state(manualLockId) === "off" ? "WYŁ." : "BRAK DANYCH"}`;
      const lightingButton = this.shadowRoot.querySelector(".lighting span");
      if (lightingButton) lightingButton.textContent = `Oświetlenie wjazdu: ${entranceLightingActive ? "WŁ." : "WYŁ."}`;
      const lightGlow = this.shadowRoot.querySelector(".entrance-light-emission");
      if (lightGlow) lightGlow.style.display = entranceLightingActive ? "inline" : "none";
      const warning = this.shadowRoot.querySelector(".photocell-warning");
      if (warning) warning.style.display = (photocellDanger || manualLockActive) ? "inline" : "none";
      const manualLabel = this.shadowRoot.querySelector(".manual-lock-label");
      if (manualLabel) manualLabel.style.display = manualLockActive ? "inline" : "none";
      const warningLabel = this.shadowRoot.querySelector(".photocell-warning");
      if (warningLabel) warningLabel.setAttribute("aria-label", manualLockActive ? "Ręczna blokada zamknięcia" : "Fotokomórka wykryła przeszkodę");
      return;
    }
    this.shadowRoot.innerHTML = `
      <style>
        :host{display:block;color:var(--primary-text-color)}
        ha-card{display:block;padding:12px;overflow:hidden;border-radius:22px;background:var(--ha-card-background,var(--card-background-color));box-shadow:var(--ha-card-box-shadow,none)}
        .head{display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:pointer;user-select:none;padding:4px}
        h2{font-size:20px;margin:0;font-weight:600}.status{font-size:14px;font-weight:500;text-align:right;white-space:nowrap}
        .status.closed{color:#42c878}.status.open{color:#ff4545;font-weight:800;text-shadow:0 0 8px rgba(255,50,50,.65)}.status.pedestrian-open{color:#ff3333;font-weight:700}.status.moving{color:#ffbd4a}
        .manual-lock-label{fill:#ff4545;font-size:12px;font-weight:900;letter-spacing:.45px;text-anchor:middle;paint-order:stroke;stroke:rgba(20,20,20,.95);stroke-width:2.4px;stroke-linejoin:round;animation:manualLockPulse 1.5s ease-in-out infinite}
        @keyframes manualLockPulse{0%,100%{opacity:1;text-shadow:0 0 5px rgba(255,35,35,.65),0 0 11px rgba(255,35,35,.35)}50%{opacity:.62;text-shadow:0 0 2px rgba(255,35,35,.35)}}
        .scene{width:100%;margin:0;overflow:hidden}svg{display:block;width:100%;height:155px}
        .gate-leaf{transition:transform 1.05s linear}
        .beacon-emission{transition:opacity .2s ease}
        .beacon-blink{animation:beaconBlink 1s steps(1,end) infinite}
        @keyframes beaconBlink{0%,49.999%{opacity:0}50%,100%{opacity:1}}
        .pillar-lock-flash-fast{animation:pillarLockFlashFast 300ms linear 3}
        .pillar-lock-flash-slow{animation:pillarLockFlashSlow 1s linear 3}
        .pillar-press-accepted{animation:pillarPressAccepted 300ms ease-in-out 3}
        .pillar-press-blocked{animation:pillarPressBlocked 300ms ease-in-out 3}
        @keyframes pillarLockFlashFast{0%,49.999%{opacity:1}50%,99.999%{opacity:.12}100%{opacity:1}}
        @keyframes pillarLockFlashSlow{0%,49.999%{opacity:1}50%,99.999%{opacity:.12}100%{opacity:1}}
        @keyframes pillarPressAccepted{0%,100%{fill:#42c878;filter:drop-shadow(0 0 1px #42c878)}50%{fill:#baffd2;filter:drop-shadow(0 0 7px #42c878)}}
        @keyframes pillarPressBlocked{0%,100%{fill:#ed4545;filter:drop-shadow(0 0 1px #ed4545)}50%{fill:#ffd0d0;filter:drop-shadow(0 0 7px #ed4545)}}
        .actions{display:grid;grid-template-columns:${auxiliaryMode === "none" ? "1fr" : "1fr 1fr"};gap:8px;margin-top:8px}
        button{touch-action:pan-y;-webkit-user-select:none;user-select:none;min-height:48px;border:0;border-radius:16px;padding:14px;background:var(--secondary-background-color);color:var(--primary-text-color);font:inherit;font-weight:600;cursor:pointer}
        button.main{color:#429ee8}
        button.pedestrian{color:${wicketOpen || open || moving ? "#429ee8" : "#39b982"}}
        button.lighting{color:#e7b84b}
        .controls{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:7px}
        .controls button{min-height:36px;padding:7px 5px;border-radius:10px;font-size:11px;line-height:1.15;font-weight:600;gap:4px}
        .controls button ha-icon{--mdc-icon-size:18px}
        .controls button span{min-width:0;overflow-wrap:anywhere}
        button.pillar-lock{color:var(--primary-color)}
        button.manual-lock-toggle{color:#ed6565}
        button ha-icon{--mdc-icon-size:28px;flex:0 0 auto}
        button{display:flex;align-items:center;justify-content:center;gap:9px}
      </style>
      <ha-card>
        <div class="head" role="button" tabindex="0"><h2>${esc(this._config.name)}</h2><div class="status ${statusClass}">${esc(statusLabel)}</div></div>
        <div class="scene">
          <svg viewBox="0 0 400 155" width="100%" height="155" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Brama wjazdowa">
            <defs>
              <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#607984" stop-opacity=".08"/><stop offset="100%" stop-color="#182b35" stop-opacity=".25"/></linearGradient>
              <linearGradient id="gateFill" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#465b65"/><stop offset="50%" stop-color="#80949d"/><stop offset="100%" stop-color="#465b65"/></linearGradient>
              <radialGradient id="lampOuterGlow"><stop offset="0%" stop-color="#fff3ad" stop-opacity=".95"/><stop offset="35%" stop-color="#ffb32b" stop-opacity=".72"/><stop offset="70%" stop-color="#ff7b16" stop-opacity=".38"/><stop offset="100%" stop-color="#ff9f24" stop-opacity="0"/></radialGradient><radialGradient id="lampLight"><stop offset="0%" stop-color="#fffbd8" stop-opacity="1"/><stop offset="35%" stop-color="#fff17a" stop-opacity=".95"/><stop offset="70%" stop-color="#ff9c22" stop-opacity=".75"/><stop offset="100%" stop-color="#ffad35" stop-opacity="0"/></radialGradient>
              <filter id="lampDiffusion" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="7"/></filter>
              <radialGradient id="pillarLight"><stop offset="0%" stop-color="#ffe6a0" stop-opacity=".65"/><stop offset="55%" stop-color="#ffc65e" stop-opacity=".28"/><stop offset="100%" stop-color="#ffb52e" stop-opacity="0"/></radialGradient>
            </defs>
            <g transform="${direction === "left" ? "translate(400 0) scale(-1 1)" : ""}"><rect x="2" y="2" width="396" height="150" rx="12" fill="url(#sky)"/>
            <path d="M5 130 H395" stroke="#637983" stroke-width="2" opacity=".7"/><path d="M5 141 H395" stroke="#637983" stroke-width="1" opacity=".22"/>
            <g fill="#637983" stroke="#344953" stroke-width="1"><rect x="5" y="47" width="30" height="11" rx="1"/><rect x="5" y="63" width="30" height="11" rx="1"/><rect x="5" y="79" width="30" height="11" rx="1"/><rect x="5" y="95" width="30" height="11" rx="1"/><rect x="298" y="47" width="97" height="11" rx="1"/><rect x="298" y="63" width="97" height="11" rx="1"/><rect x="298" y="79" width="97" height="11" rx="1"/><rect x="298" y="95" width="97" height="11" rx="1"/></g>
            <rect x="34" y="30" width="17" height="100" rx="2" fill="#9aa8ad" stroke="#637983" stroke-width="2"/><path d="M32 30 H53" stroke="#d0d8db" stroke-width="4"/>
            <rect x="279" y="30" width="19" height="100" rx="2" fill="#9aa8ad" stroke="#637983" stroke-width="2"/><path d="M277 30 H300" stroke="#d0d8db" stroke-width="4"/>
            <g class="entrance-light-emission" style="display:${entranceLightingActive ? "inline" : "none"}"><ellipse cx="42.5" cy="38" rx="34" ry="42" fill="url(#pillarLight)"/><ellipse cx="288.5" cy="38" rx="36" ry="43" fill="url(#pillarLight)"/><circle cx="42.5" cy="34" r="3.5" fill="#fff0b1"/><circle cx="288.5" cy="34" r="3.5" fill="#fff0b1"/></g>
            <path d="M281 30 V22 Q281 10 288.5 10 Q296 10 296 22 V30 Z"
                  fill="#596a70" stroke="#46565e" stroke-width="1.5"/>
            <g class="beacon-emission ${lampBlink ? "beacon-blink" : ""}" style="opacity:${lamp ? "1" : "0"};animation-delay:${lampBlink ? "-" + lampBlinkPhase.toFixed(3) + "s" : "0s"}">
              <ellipse cx="288.5" cy="27" rx="57" ry="48" fill="url(#lampOuterGlow)" filter="url(#lampDiffusion)"/><ellipse cx="288.5" cy="27" rx="36" ry="30" fill="url(#lampLight)" filter="url(#lampDiffusion)"/><ellipse cx="288.5" cy="27" rx="14" ry="12" fill="#ff9e20" opacity=".95"/><path d="M284 23 V17 Q288.5 12 293 17 V23 Z" fill="#fffbd6" stroke="#ffb32b" stroke-width=".8"/>
            </g><rect x="280" y="29" width="17" height="4" rx="1" fill="#637983"/>
            <g class="gate-leaf" transform="translate(${shift},0)">
              <rect x="51" y="44" width="228" height="83" fill="none" stroke="#344953" stroke-width="2"/>
              <path d="M57 49V113 M71.5 49V113 M86 49V113 M100.5 49V113 M115 49V113 M129.5 49V113 M144 49V113 M158.5 49V113 M173 49V113 M187.5 49V113 M202 49V113 M216.5 49V113 M231 49V113 M245.5 49V113 M260 49V113 M274.5 49V113" stroke="#8fa2aa" stroke-width="9" stroke-linecap="butt"/>
              <path d="M57 49V113 M71.5 49V113 M86 49V113 M100.5 49V113 M115 49V113 M129.5 49V113 M144 49V113 M158.5 49V113 M173 49V113 M187.5 49V113 M202 49V113 M216.5 49V113 M231 49V113 M245.5 49V113 M260 49V113 M274.5 49V113" stroke="#425760" stroke-width="1.4" fill="none"/>
              <rect x="51" y="114" width="228" height="6" fill="#344953"/><rect x="51" y="122" width="228" height="5" fill="#526872"/>
              <path d="M279 44 L355 101 L355 127 L279 127 Z" fill="#536a74" fill-opacity=".18" stroke="#344953" stroke-width="3"/><path d="M286 54 L344 101 M286 73 L324 101" stroke="#91a3ab" stroke-width="3" opacity=".75"/>
            </g>
            <!-- Stylizowany napęd BFT DEIMOS ULTRA BT B600: obudowa, logo i dolny panel ULTRA -->
            <g transform="translate(303 94)">
              <path d="M4 6 Q4 2 9 1 L25 1 Q30 2 30 7 L30 29 L4 29 Z"
                    fill="#172b49" stroke="#52647b" stroke-width="1.2"/>
              <path d="M7 5 Q8 3 11 3 H24 Q27 3 28 6 V24 H7 Z"
                    fill="#203958" stroke="#314d6c" stroke-width=".7"/>
              <rect x="15" y="7" width="8" height="5" rx="1" fill="#d9272e" stroke="#f05a5f" stroke-width=".45"/>
              <text x="19" y="10.8" text-anchor="middle" font-size="3.2" font-weight="700" fill="#fff">BFT</text>
              <path d="M4 23 H30 V29 Q30 32 27 32 H7 Q4 32 4 29 Z" fill="#aeb7bd" stroke="#d2d8dc" stroke-width=".7"/>
              <rect x="8" y="24" width="18" height="5.5" rx=".8" fill="#bd202b" stroke="#e35a60" stroke-width=".5"/>
              <text x="13.6" y="27.7" text-anchor="middle" font-size="3.1" font-weight="700" fill="#fff">ULTRA</text>
              <circle cx="23.2" cy="26.8" r="1.45" fill="#c5cbd0" stroke="#5b6268" stroke-width=".45"/>
              <path d="M6 32 H29" stroke="#64717b" stroke-width="1"/>
            </g>
            <g class="photocell-warning" transform="translate(174.5 79)" aria-label="${manualLockActive ? "Ręczna blokada zamknięcia" : "Fotokomórka wykryła przeszkodę"}" style="display:${photocellDanger || manualLockActive ? "inline" : "none"}"><path d="M0 -17 L19 16 H-19 Z" fill="#ffd21f" stroke="#171717" stroke-width="2.2" stroke-linejoin="round"/><path d="M0 -7 V5" stroke="#171717" stroke-width="3.5" stroke-linecap="round"/><circle cx="0" cy="10" r="1.9" fill="#171717"/></g>
            <circle class="pillar-lock-dot" cx="42.5" cy="68" r="5.5" fill="${pillarLockState === "on" ? "#ed4545" : pillarLockState === "off" ? "#42c878" : "#89939a"}" stroke="#17252b" stroke-width="1.5" aria-label="${pillarLockState === "on" ? "Blokada przycisku słupka włączona" : pillarLockState === "off" ? "Blokada przycisku słupka wyłączona" : "Brak danych o blokadzie słupka"}"/>
            </g>
            <!-- Keep the P3 message in the foreground, centered directly below the warning triangle. -->
            <text class="manual-lock-label" x="174.5" y="111" style="display:${manualLockActive ? "inline" : "none"}">BLOKADA ZAMKNIĘCIA</text>
          </svg>
        </div>
        <div class="actions" data-auxiliary-mode="${actionConfigKey}"><button class="main"><ha-icon icon="mdi:gate"></ha-icon><span>${mainLabel}</span></button>${auxiliaryMarkup}</div>
        ${controlsMarkup}
      </ha-card>`;
    const head = this.shadowRoot.querySelector(".head");
    head.addEventListener("pointerdown", () => this._headerDown());
    for (const event of ["pointerup","pointerleave","pointercancel"]) head.addEventListener(event, () => this._headerUp());
    head.addEventListener("click", () => { if (this._holdFired) { this._holdFired = false; return; } this._moreInfo(this._entity("status")); });
    head.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this._moreInfo(this._entity("status")); } });
    this._bindActionButtons(pedestrianEnabled);
    this._applyPillarPressFlash(this.shadowRoot.querySelector(".pillar-lock-dot"));
    this.shadowRoot.querySelector(".pillar-lock")?.addEventListener("click", () => this._toggleSwitch(this._entity("pillar_button_lock")));
    this.shadowRoot.querySelector(".manual-lock-toggle")?.addEventListener("click", () => this._toggleSwitch(this._entity("manual_lock")));
    this.shadowRoot.querySelector(".lighting")?.addEventListener("click", () => this._toggleLighting(this._entity("entrance_lighting")));
  }
  _renderPreview() {
    this.shadowRoot.innerHTML = `
      <style>
        :host{display:block;color:var(--primary-text-color)}
        ha-card{display:block;padding:12px;overflow:hidden;border-radius:20px;background:var(--ha-card-background,var(--card-background-color));box-shadow:var(--ha-card-box-shadow,none)}
        .head{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:3px 4px 8px}
        h2{font-size:18px;margin:0;font-weight:650}.status{font-size:13px;font-weight:600;color:#42c878;white-space:nowrap}
        .scene{width:100%;overflow:hidden;border-radius:12px;background:linear-gradient(180deg,rgba(100,130,145,.10),rgba(30,55,65,.16))}
        svg{display:block;width:100%;height:auto;max-height:142px}
        .actions,.controls{display:grid;gap:7px;margin-top:8px}
        .actions{grid-template-columns:1fr 1fr}.controls{grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
        button{display:flex;min-width:0;min-height:43px;align-items:center;justify-content:center;gap:5px;padding:7px 4px;border:0;border-radius:12px;background:var(--secondary-background-color);color:var(--primary-text-color);font:inherit;font-size:11px;line-height:1.2;font-weight:600;text-align:center}
        .controls button{min-height:34px;padding:5px 3px;border-radius:9px;font-size:9px;line-height:1.1;gap:3px}
        .controls ha-icon{--mdc-icon-size:15px}
        button.main{color:#429ee8}button.pedestrian{color:#39b982}button.pillar{color:var(--primary-color)}button.lock{color:#ed6565}button.light{color:#e7b84b}
        ha-icon{--mdc-icon-size:19px;flex:0 0 auto}
      </style>
      <ha-card>
        <div class="head"><h2>${esc(this._config.name || "Brama wjazdowa")}</h2><div class="status">● Zamknięta</div></div>
        <div class="scene">
          <svg viewBox="0 0 400 150" role="img" aria-label="Podgląd bramy przesuwnej BFT">
            <defs>
              <linearGradient id="previewGate" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9aabb2"/><stop offset="1" stop-color="#526a75"/></linearGradient>
              <linearGradient id="previewSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8299a3" stop-opacity=".10"/><stop offset="1" stop-color="#263d48" stop-opacity=".20"/></linearGradient>
            </defs>
            <rect x="3" y="3" width="394" height="144" rx="11" fill="url(#previewSky)"/>
            <path d="M5 126H395" stroke="#71858d" stroke-width="2" opacity=".8"/>
            <g fill="#647b85" stroke="#40545e" stroke-width="1"><path d="M5 48H34V106H5Z M298 48H395V106H298Z"/><path d="M5 61H34 M5 75H34 M5 89H34 M298 61H395 M298 75H395 M298 89H395" stroke="#9aabb2" stroke-width="2"/></g>
            <rect x="35" y="29" width="16" height="98" rx="2" fill="#aab7bc" stroke="#61747d" stroke-width="2"/>
            <rect x="279" y="29" width="19" height="98" rx="2" fill="#aab7bc" stroke="#61747d" stroke-width="2"/>
            <path d="M280 29V21Q280 10 288.5 10Q297 10 297 21V29" fill="#596b73" stroke="#40545e" stroke-width="1.5"/>
            <ellipse cx="288.5" cy="27" rx="18" ry="12" fill="#ffb52e" opacity=".25"/><ellipse cx="288.5" cy="25" rx="7" ry="5" fill="#ffd46a"/>
            <rect x="51" y="43" width="228" height="83" fill="url(#previewGate)" stroke="#344953" stroke-width="2"/>
            <path d="M58 48V121 M72 48V121 M86 48V121 M100 48V121 M114 48V121 M128 48V121 M142 48V121 M156 48V121 M170 48V121 M184 48V121 M198 48V121 M212 48V121 M226 48V121 M240 48V121 M254 48V121 M268 48V121" stroke="#bdc8cc" stroke-width="8"/>
            <path d="M58 48V121 M72 48V121 M86 48V121 M100 48V121 M114 48V121 M128 48V121 M142 48V121 M156 48V121 M170 48V121 M184 48V121 M198 48V121 M212 48V121 M226 48V121 M240 48V121 M254 48V121 M268 48V121" stroke="#435963" stroke-width="1.2"/>
            <path d="M279 43L354 99V126H279Z" fill="#526a75" fill-opacity=".2" stroke="#344953" stroke-width="2.5"/>
            <g transform="translate(306 94)"><rect x="0" y="0" width="26" height="31" rx="4" fill="#203958" stroke="#718391"/><rect x="4" y="4" width="18" height="6" rx="1" fill="#d9272e"/><text x="13" y="9" text-anchor="middle" font-size="4.5" font-weight="700" fill="#fff">BFT</text><rect x="4" y="18" width="18" height="8" rx="1" fill="#bd202b"/><text x="13" y="24" text-anchor="middle" font-size="4" font-weight="700" fill="#fff">ULTRA</text></g>
            <circle cx="43" cy="67" r="5" fill="#42c878" stroke="#263b44" stroke-width="1.5"/>
          </svg>
        </div>
        <div class="actions">
          <button class="main"><ha-icon icon="mdi:gate"></ha-icon>Brama - Otwórz</button>
          <button class="pedestrian"><ha-icon icon="mdi:walk"></ha-icon>Furtka - Otwórz</button>
        </div>
        <div class="controls">
          <button class="pillar"><ha-icon icon="mdi:shield-lock"></ha-icon>Blokada słupka</button>
          <button class="lock"><ha-icon icon="mdi:lock"></ha-icon>Blokada zamknięcia</button>
          <button class="light"><ha-icon icon="mdi:lightbulb"></ha-icon>Oświetlenie</button>
        </div>
      </ha-card>`;
  }
  static getConfigElement() { return document.createElement("brama-przesuwna-bft-card-editor"); }
  static getStubConfig() { return { name: "Brama wjazdowa" }; }
}

class BramaPrzesuwnaBFTCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = { name:"Brama wjazdowa", radio:{} };
    this._hass = null;
    this._loading = false;
    this._deviceName = "Nie wykryto sterownika";
    this._registriesLoaded = false;
  }
  setConfig(config) {
    this._config = { name:"Brama wjazdowa", ...config, radio:{...(config?.radio || {})} };
    this._render();
  }
  set hass(value) {
    this._hass = value;
    if (value && !this._registriesLoaded) {
      this._registriesLoaded = true;
      this._autoDetect();
    }
    this._render();
  }
  get hass() { return this._hass; }
  _fire() {
    this.dispatchEvent(new CustomEvent("config-changed", {
      detail:{config:this._config}, bubbles:true, composed:true
    }));
  }
  _norm(v) {
    return String(v||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"")
      .toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  }
  async _autoDetect() {
    if (this._loading || !this._hass) return;
    this._loading = true; this._render();
    try {
      const [devices, entities] = await Promise.all([
        this._hass.callWS({type:"config/device_registry/list"}),
        this._hass.callWS({type:"config/entity_registry/list"})
      ]);
      const entityRows = entities || [];
      const candidates = (devices || []).map(d => {
        const owned = entityRows.filter(e => e.device_id === d.id ||
          (e.config_entry_id && (d.config_entries || []).includes(e.config_entry_id)));
        const meta = this._norm([d.manufacturer,d.model,d.name,d.name_by_user,
          ...(d.identifiers || []).flat(), ...(d.connections || []).flat()].join(" "));
        const entityText = this._norm(owned.map(e => [e.entity_id,e.original_name,e.name].join(" ")).join(" "));
        const hasStatus = /dokladny stan bramy/.test(entityText);
        const hasPosition = /pozycja bramy/.test(entityText);
        const hasMain = /otworz zamknij brame/.test(entityText);
        const hasPedestrian = /otworz jako furtke/.test(entityText);
        const isESPHome = owned.some(e => e.platform === "esphome");
        const exactProject = /marlip1981|brama przesuwna bft/.test(meta);
        const explicitBFT = /bft|deimos/.test(meta);
        const entityFingerprint = isESPHome && ((hasStatus && hasPosition) ||
          (hasMain && hasPedestrian) || (hasStatus && hasMain && hasPosition));
        let score = 0;
        if (exactProject) score += 100;
        if (explicitBFT) score += 40;
        if (entityFingerprint) score += 60;
        if (hasStatus) score += 12;
        if (hasPosition) score += 12;
        if (hasMain) score += 8;
        if (hasPedestrian) score += 8;
        if (isESPHome) score += 5;
        return {device:d,owned,score,eligible:exactProject || (explicitBFT && isESPHome) || entityFingerprint};
      }).filter(c => c.eligible).sort((a,b) => b.score-a.score);
      const candidate = candidates[0];
      if (!candidate) {
        this._deviceName = "Nie wykryto sterownika BFT. Wymagane są dane projektu BFT lub charakterystyczny zestaw encji ESPHome.";
        return;
      }
      if (candidates.length > 1 && candidates[0].score === candidates[1].score) {
        this._deviceName = "Wykryto kilka możliwych sterowników BFT. Wybierz encje ręcznie.";
        return;
      }
      this._deviceName = candidate.device.name_by_user || candidate.device.name || "Sterownik bramy BFT";
      for (const [role, rule] of Object.entries(ROLES)) {
        if (this._config.radio[role]) continue;
        const match = candidate.owned.find(e => rule.domains.includes(e.entity_id.split(".")[0]) &&
          rule.test.test(this._norm([e.entity_id,e.original_name,e.name].join(" "))));
        if (match) this._config.radio[role] = match.entity_id;
      }
      this._fire();
    } catch(err) {
      console.warn("Brama BFT: nie udało się pobrać rejestrów HA", err);
      this._deviceName = "Błąd odczytu rejestru urządzeń HA. Możesz ponowić wykrywanie.";
    } finally {
      this._loading = false;
      this._render();
    }
  }
  _set(key,value) {
    this._config = {...this._config,radio:{...this._config.radio,[key]:value}};
    this._fire(); this._render();
  }
  _options(role) {
    const domains = ROLES[role].domains;
    return Object.values(this._hass?.states || {})
      .filter(s => domains.includes(s.entity_id.split(".")[0]))
      .sort((a,b) => a.entity_id.localeCompare(b.entity_id));
  }
  _render() {
    if (!this.shadowRoot) return;
    const options = role => this._options(role).map(s =>
      `<option value="${esc(s.entity_id)}" ${this._config.radio[role]===s.entity_id?"selected":""}>${esc(s.attributes?.friendly_name||s.entity_id)} — ${esc(s.entity_id)}</option>`
    ).join("");
    this.shadowRoot.innerHTML = `
      <style>
        :host{display:block;color:var(--primary-text-color)}.field{display:block;margin:12px 0}
        label{display:block;margin-bottom:5px;color:var(--secondary-text-color)}
        select,input{box-sizing:border-box;width:100%;padding:10px;color:var(--primary-text-color);background:var(--card-background-color);border:1px solid var(--divider-color);border-radius:8px;font:inherit}
        button{padding:10px 14px;border:0;border-radius:8px;background:var(--secondary-background-color);color:var(--primary-text-color);font:inherit;cursor:pointer}
        button:disabled{opacity:.5}.hint{color:var(--secondary-text-color);font-size:12px}
      </style>
      <p class="hint">${this._loading?"Wykrywanie sterownika i encji…":esc(this._deviceName)}</p>
      <div class="field"><button class="detect" ${this._loading?"disabled":""}>Wykryj sterownik ponownie</button></div>
      ${Object.entries(ROLES).filter(([role]) => !["gate_button_event","wicket_button_event","pillar_button_event","pillar_button_input"].includes(role)).map(([role,meta])=>`
        <div class="field"><label>${meta.label}</label><select data-role="${role}">
          <option value="">— wybierz encję —</option>${options(role)}
        </select></div>`).join("")}
      <p class="hint">Najpierw wybierz sterownik i sprawdź przypisane encje. Automatyczne przypisanie dotyczy wyłącznie encji sterownika BFT; listy pozwalają też wskazać je ręcznie. Przycisk bramy i przycisk częściowego otwarcia rozróżniają krótkie naciśnięcie oraz długie przytrzymanie; karta pokazuje ostatnio rozpoznane zdarzenie, jeśli firmware udostępnia odpowiednie sensory.</p>
      <div class="field"><label>Nazwa karty</label><input class="name" value="${esc(this._config.name||"")}"></div>
      <div class="field"><label>Tryb lampki na tej karcie</label><select class="lamp-mode">
        <option value="integration" ${(!this._config.lamp_mode || this._config.lamp_mode==="integration")?"selected":""}>Użyj ustawienia integracji</option>
        <option value="auto" ${this._config.lamp_mode==="auto"?"selected":""}>Automatyczny — miga podczas zamykania</option>
        <option value="always_blink" ${this._config.lamp_mode==="always_blink"?"selected":""}>Zawsze miga podczas ruchu bramy</option>
        <option value="no_blink" ${this._config.lamp_mode==="no_blink"?"selected":""}>Bez migania — świeci ciągle podczas ruchu</option>
      </select></div>
      <div class="field"><label>Przycisk częściowego otwarcia (P2)</label><select class="pedestrian-mode">
        <option value="integration" ${(!this._config.pedestrian_mode || this._config.pedestrian_mode==="integration")?"selected":""}>Użyj ustawienia integracji</option>
        <option value="on" ${this._config.pedestrian_mode==="on"?"selected":""}>Pokaż na karcie</option>
        <option value="off" ${this._config.pedestrian_mode==="off"?"selected":""}>Ukryj na karcie</option>
      </select></div>
      <div class="field"><label>Oświetlenie wjazdu (P4)</label><select class="lighting-mode">
        <option value="integration" ${(!this._config.entrance_lighting || this._config.entrance_lighting==="integration")?"selected":""}>Użyj ustawienia integracji</option>
        <option value="on" ${this._config.entrance_lighting==="on"?"selected":""}>Włącz obsługę na karcie</option>
        <option value="off" ${this._config.entrance_lighting==="off"?"selected":""}>Wyłącz obsługę na karcie</option>
      </select></div>
      <div class="field"><label>Kierunek otwierania</label><select class="opening-direction">
        <option value="integration" ${(!this._config.opening_direction || this._config.opening_direction==="integration")?"selected":""}>Użyj ustawienia integracji</option>
        <option value="left" ${this._config.opening_direction==="left"?"selected":""}>W lewo</option>
        <option value="right" ${this._config.opening_direction==="right"?"selected":""}>W prawo</option>
      </select></div>
`;
    this.shadowRoot.querySelector(".name")?.addEventListener("change", e => {
      this._config = {...this._config,name:e.target.value}; this._fire();
    });
    this.shadowRoot.querySelector(".lamp-mode")?.addEventListener("change", e => {
      this._config = {...this._config,lamp_mode:e.target.value}; this._fire(); this._render();
    });
    // Per-card overrides; integration settings remain the default source.
    for (const [selector, key] of [[".pedestrian-mode","pedestrian_mode"],[".lighting-mode","entrance_lighting"],[".opening-direction","opening_direction"]]) {
      this.shadowRoot.querySelector(selector)?.addEventListener("change", e => {
        this._config = {...this._config,[key]:e.target.value}; this._fire(); this._render();
      });
    }
    this.shadowRoot.querySelector(".detect")?.addEventListener("click", () => this._autoDetect());
    this.shadowRoot.querySelectorAll("select[data-role]").forEach(el =>
      el.addEventListener("change", e => this._set(e.target.dataset.role,e.target.value)));
  }
}

if (!customElements.get("brama-przesuwna-bft-card")) customElements.define("brama-przesuwna-bft-card", BramaPrzesuwnaBFTCard);
if (!customElements.get("brama-przesuwna-bft-card-editor")) customElements.define("brama-przesuwna-bft-card-editor", BramaPrzesuwnaBFTCardEditor);
window.customCards = window.customCards || [];
if (!window.customCards.some(card => card.type === "brama-przesuwna-bft-card")) {
  window.customCards.push({
    type: "brama-przesuwna-bft-card",
    name: "Brama przesuwna BFT",
    description: "Karta sterowania bramą z funkcją częściowego otwarcia.",
    preview: true,
    getEntitySuggestion: (hass, entityId) => {
      const state = hass?.states?.[entityId];
      const label = state?.attributes?.friendly_name || "";
      const searchable = normalize(`${entityId} ${label}`);
      const isGateEntity = Object.values(ROLES).some(role => role.test.test(searchable));
      if (!isGateEntity) return null;
      return {
        config: { type: "custom:brama-przesuwna-bft-card" },
      };
    },
  });
}
};

// add_extra_js_url modules can run before HA replaces the native registry with
// its scoped-registry polyfill. Waiting only for window.load is not sufficient:
// the app entrypoint is itself loaded asynchronously. Detect the final registry,
// then wait for HA's root element before defining this card.
const registerAfterHomeAssistantReady = async () => {
  const initialRegistry = window.customElements;
  await new Promise((resolve) => {
    const checkRegistry = () => {
      const registry = window.customElements;
      if (registry !== initialRegistry || registry.get("home-assistant")) {
        resolve();
        return;
      }
      window.setTimeout(checkRegistry, 25);
    };
    checkRegistry();
  });

  await window.customElements.whenDefined("home-assistant");
  registerBramaCard();
};

const scheduleRegistration = () => {
  registerAfterHomeAssistantReady().catch((error) => {
    console.error("Brama przesuwna BFT: nie udało się zarejestrować karty", error);
  });
};

if (document.readyState === "complete") {
  window.setTimeout(scheduleRegistration, 0);
} else {
  window.addEventListener("load", scheduleRegistration, { once: true });
}
})();
