window.DashboardHeatingTab = (() => {
    let selectedHours = 24;
    let lastPowerConfig = null;
    let lastManifoldConfig = null;
    let settingsObserverStarted = false;
    let settingsMountTimer = null;

    function esc(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function fmtNum(val, digits = 1, suffix = "") {
        if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
        return `${Number(val).toFixed(digits)}${suffix}`;
    }

    function fmtHours(hours) {
        if (hours === null || hours === undefined || Number.isNaN(Number(hours))) return "—";
        const totalMin = Math.max(0, Math.round(Number(hours) * 60));
        const h = Math.floor(totalMin / 60);
        const m = totalMin % 60;
        return `${h} óra ${m} perc`;
    }

    function translateMode(mode) {
        const m = String(mode || "").toLowerCase();
        if (m === "active_fan") return "🟢 Aktív ventilátor";
        if (m === "passive_convection") return "🟡 Nyugalmi konvekció";
        if (m === "radiative") return "🟢 Radiátoros üzem";
        if (m === "off") return "⚪ Áll / Nincs keringés";
        return mode || "—";
    }

    function translateGenState(st) {
        const s = String(st || "").toLowerCase();
        if (s === "heating" || s === "heat" || s === "on") return "🟢 Fűt";
        if (s === "heat_cool" || s === "auto") return "🟢 Aktív (Auto)";
        if (s === "idle" || s === "standby") return "⚪ Készenlét";
        if (s === "cooling" || s === "cool") return "🔵 Hűt";
        if (s === "off") return "⚪ Ki";
        if (s === "unlinked") return "⚠️ Nincs HA entitás";
        return st || "—";
    }

    function translateGenKind(kind) {
        const k = String(kind || "").toLowerCase();
        if (k === "electric") return "⚡ Elektromos";
        if (k === "boiler") return "🪵 Kazán";
        return "❄️ Klíma";
    }

    function parseNumInput(elId, fallback) {
        const el = document.getElementById(elId);
        if (!el) return fallback;
        const raw = String(el.value ?? "").replace(",", ".").trim();
        const num = parseFloat(raw);
        return Number.isNaN(num) ? fallback : num;
    }

    function notify(msg) {
        if (typeof showToast === "function") {
            showToast(msg);
        } else {
            console.log(msg);
        }
    }

    function getHostContainer() {
        return (
            document.getElementById("dash-sub-heating") ||
            document.getElementById("dash-tab-heating") ||
            document.getElementById("tab-heating") ||
            document.getElementById("dashboard-heating-container")
        );
    }

    function ensureLayout() {
        const host = getHostContainer();
        if (!host) return null;
        if (host.dataset.heatingLayoutReady === "5") return host;

        host.dataset.heatingLayoutReady = "5";
        host.innerHTML = `
            <div id="ht-error-banner" style="display:none; margin-bottom:14px; padding:12px 14px; border-radius:8px; border:1px solid rgba(239,68,68,0.55); background:rgba(239,68,68,0.14); color:#fca5a5; font-size:0.85rem;"></div>

            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap:14px; margin-bottom:16px;">
                <div class="card" style="margin:0;">
                    <div style="font-size:0.82rem; color:var(--muted);">🛢️ Puffertartály & Hasznos Tartalék</div>
                    <div id="ht-kpi-buf-main" style="font-size:1.55rem; font-weight:700; margin:6px 0 4px 0;">— kWh</div>
                    <div id="ht-kpi-buf-sub" style="font-size:0.8rem; color:var(--muted);">Töltöttség: — • Készenléti veszteség: —</div>
                </div>
                <div class="card" style="margin:0;">
                    <div style="font-size:0.82rem; color:var(--muted);">⏳ Becsült Áthidalási Idő</div>
                    <div id="ht-kpi-bridge-main" style="font-size:1.55rem; font-weight:700; margin:6px 0 4px 0;">—</div>
                    <div id="ht-kpi-bridge-sub" style="font-size:0.8rem; color:var(--muted);">Fűtőkör alapján: — • Hasznos alsó határ: —</div>
                </div>
                <div class="card" style="margin:0;">
                    <div style="font-size:0.82rem; color:var(--muted);">🔥 Fűtőköri Teljesítmény vs. Hőveszteség</div>
                    <div id="ht-kpi-power-main" style="font-size:1.55rem; font-weight:700; margin:6px 0 4px 0;">— kW</div>
                    <div id="ht-kpi-power-sub" style="font-size:0.8rem; color:var(--muted);">Épület veszteség: — • Mérleg: —</div>
                </div>
                <div class="card" style="margin:0;">
                    <div style="font-size:0.82rem; color:var(--muted);">💧 Előremenő / Visszatérő & Térfogatáram</div>
                    <div id="ht-kpi-hyd-main" style="font-size:1.55rem; font-weight:700; margin:6px 0 4px 0;">— / — °C</div>
                    <div id="ht-kpi-hyd-sub" style="font-size:0.8rem; color:var(--muted);">ΔT: — K • Térfogatáram: — L/perc</div>
                </div>
            </div>

            <div class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
                    <h2 style="margin:0; border:none; padding:0;">🎛️ Vezérlési Reteszek és Hidraulikai Állapot</h2>
                    <span id="ht-manifold-badge" class="badge">Körök betöltése...</span>
                </div>
                <div id="ht-interlocks-grid" style="display:grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap:12px; margin-bottom:12px;"></div>
                <div id="ht-actuators-bar" style="display:flex; flex-wrap:wrap; gap:8px;"></div>
            </div>

            <!-- 1. TÁBLÁZAT: Vízoldali Hőleadók -->
            <div class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
                    <h2 style="margin:0; border:none; padding:0;">🌡️ Vízoldali Hőleadók (Fancoilok és Radiátorok)</h2>
                    <div id="ht-emitters-totals" style="font-size:0.85rem; color:var(--accent, #38bdf8); font-weight:600;"></div>
                </div>
                <div style="overflow-x:auto;">
                    <table style="width:100%; border-collapse:collapse; font-size:0.85rem;">
                        <thead>
                            <tr style="border-bottom:1px solid var(--border); text-align:left; color:var(--muted);">
                                <th style="padding:8px;">Helyiség</th>
                                <th style="padding:8px;">Hőleadó</th>
                                <th id="ht-em-col-circuit" style="padding:8px; display:none;">Osztó-gyűjtő kör</th>
                                <th style="padding:8px;">Üzemmód</th>
                                <th style="padding:8px;">Szoba / Cél</th>
                                <th style="padding:8px;">Pillanatnyi kW</th>
                                <th style="padding:8px;">Névleges (Aktív / Nyugalmi)</th>
                            </tr>
                        </thead>
                        <tbody id="ht-emitters-tbody"></tbody>
                    </table>
                </div>
            </div>

            <!-- 2. TÁBLÁZAT (KÖZÉPEN): Fancoilok Elektromos Fogyasztása -->
            <div class="card" id="ht-fancoil-elec-card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
                    <h2 style="margin:0; border:none; padding:0;">🌀 Fancoilok Elektromos Fogyasztása (Ventilátorok)</h2>
                    <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                        <div id="ht-fancoil-elec-totals" style="font-size:0.85rem; color:var(--accent, #38bdf8); font-weight:600;"></div>
                        <button type="button" class="btn btn-secondary" style="padding:5px 10px; font-size:0.78rem;" onclick="DashboardHeatingTab.openPowerConfigModal('fancoils')">⚙️ Fokozatok beállítása</button>
                    </div>
                </div>
                <div style="overflow-x:auto;">
                    <table style="width:100%; border-collapse:collapse; font-size:0.85rem;">
                        <thead>
                            <tr style="border-bottom:1px solid var(--border); text-align:left; color:var(--muted);">
                                <th style="padding:8px;">Helyiség</th>
                                <th style="padding:8px;">Fancoil</th>
                                <th style="padding:8px;">Aktív fokozat</th>
                                <th style="padding:8px;">Fokozat-profil (1 / 2 / 3.)</th>
                                <th style="padding:8px;">Pillanatnyi W</th>
                                <th style="padding:8px;">Forrás</th>
                            </tr>
                        </thead>
                        <tbody id="ht-fancoil-elec-tbody"></tbody>
                    </table>
                </div>
            </div>

            <!-- 3. TÁBLÁZAT: Helyi Kiegészítő Hőtermelők (Klímák, Elektromos fűtések) -->
            <div class="card" id="ht-local-gens-card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
                    <h2 style="margin:0; border:none; padding:0;">❄️⚡ Helyi Kiegészítő Hőtermelők (Klímák, Elektromos fűtések)</h2>
                    <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                        <div id="ht-local-gens-totals" style="font-size:0.85rem; color:var(--accent, #38bdf8); font-weight:600;"></div>
                        <button type="button" class="btn btn-secondary" style="padding:5px 10px; font-size:0.78rem;" onclick="DashboardHeatingTab.openPowerConfigModal('electric')">⚙️ Klímák & Elektromos beállítása</button>
                    </div>
                </div>
                <div style="overflow-x:auto;">
                    <table style="width:100%; border-collapse:collapse; font-size:0.85rem;">
                        <thead>
                            <tr style="border-bottom:1px solid var(--border); text-align:left; color:var(--muted);">
                                <th style="padding:8px;">Helyiség</th>
                                <th style="padding:8px;">Hőtermelő</th>
                                <th style="padding:8px;">Állapot</th>
                                <th style="padding:8px;">Szoba / Cél</th>
                                <th style="padding:8px;">Villamos fogyasztás</th>
                                <th style="padding:8px;">Becsült hő / Névleges</th>
                                <th style="padding:8px;">Forrás</th>
                            </tr>
                        </thead>
                        <tbody id="ht-local-gens-tbody"></tbody>
                    </table>
                </div>
            </div>

            <div class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
                    <h2 style="margin:0; border:none; padding:0;">📈 Puffer és Fűtőköri Hőmérséklet-görbe</h2>
                    <div style="display:flex; gap:6px;">
                        <button type="button" class="btn btn-secondary ht-range-btn" data-hours="6" onclick="DashboardHeatingTab.setHistoryHours(6)">6 óra</button>
                        <button type="button" class="btn ht-range-btn" data-hours="24" onclick="DashboardHeatingTab.setHistoryHours(24)">24 óra</button>
                        <button type="button" class="btn btn-secondary ht-range-btn" data-hours="72" onclick="DashboardHeatingTab.setHistoryHours(72)">3 nap</button>
                        <button type="button" class="btn btn-secondary ht-range-btn" data-hours="168" onclick="DashboardHeatingTab.setHistoryHours(168)">7 nap</button>
                    </div>
                </div>
                <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:0.8rem; margin-bottom:8px;">
                    <span><strong style="color:#f97316;">━</strong> Puffer (°C)</span>
                    <span><strong style="color:#ef4444;">━</strong> Előremenő (°C)</span>
                    <span><strong style="color:#38bdf8;">━</strong> Visszatérő (°C)</span>
                    <span><strong style="color:#22c55e;">━</strong> Külső (°C)</span>
                </div>
                <div id="ht-history-chart" style="width:100%; min-height:220px; background:rgba(15,23,42,0.45); border:1px solid var(--border); border-radius:8px; padding:10px;"></div>
                <div id="ht-daily-rollup-wrap" style="margin-top:14px;"></div>
            </div>
        `;
        return host;
    }

    function showErrorBanner(msg) {
        const el = document.getElementById("ht-error-banner");
        if (!el) return;
        if (msg) {
            el.style.display = "block";
            el.innerHTML = `<strong>⚠️ Adatbetöltési hiba:</strong> ${esc(msg)}`;
        } else {
            el.style.display = "none";
            el.textContent = "";
        }
    }

    function renderSvgChart(samples) {
        const container = document.getElementById("ht-history-chart");
        if (!container) return;

        if (!Array.isArray(samples) || samples.length < 2) {
            container.innerHTML = `
                <div style="padding:36px 16px; text-align:center; color:var(--muted); font-size:0.86rem;">
                    ⏳ Még nincs elegendő idősoros minta a grafikonhoz (a rendszer percenként rögzíti az élő adatokat).
                </div>
            `;
            return;
        }

        const seriesDefs = [
            { key: "buffer_temp", color: "#f97316", label: "Puffer" },
            { key: "supply_temp", color: "#ef4444", label: "Előremenő" },
            { key: "return_temp", color: "#38bdf8", label: "Visszatérő" },
            { key: "outdoor_temp", color: "#22c55e", label: "Külső" },
        ];

        const allVals = [];
        samples.forEach(s => {
            seriesDefs.forEach(sd => {
                const v = s[sd.key];
                if (v !== null && v !== undefined && !Number.isNaN(Number(v))) {
                    allVals.push(Number(v));
                }
            });
        });

        if (allVals.length === 0) {
            container.innerHTML = `<div style="padding:32px; text-align:center; color:var(--muted);">Nincs numerikus hőmérséklet-adat a kiválasztott időszakban.</div>`;
            return;
        }

        const minV = Math.floor(Math.min(...allVals) - 2);
        const maxV = Math.ceil(Math.max(...allVals) + 2);
        const spanV = Math.max(5, maxV - minV);

        const W = 860;
        const H = 210;
        const padL = 42;
        const padR = 16;
        const padT = 14;
        const padB = 26;
        const plotW = W - padL - padR;
        const plotH = H - padT - padB;

        const xForIdx = idx => padL + (idx / Math.max(1, samples.length - 1)) * plotW;
        const yForVal = val => padT + plotH - ((val - minV) / spanV) * plotH;

        let gridLines = "";
        const steps = 4;
        for (let i = 0; i <= steps; i++) {
            const v = minV + (spanV * i) / steps;
            const y = yForVal(v).toFixed(1);
            gridLines += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(148,163,184,0.16)" stroke-dasharray="3,3" />`;
            gridLines += `<text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" fill="#94a3b8" font-size="11">${v.toFixed(0)}°</text>`;
        }

        const firstTs = String(samples[0].ts_iso || "").slice(5, 16);
        const midTs = String(samples[Math.floor(samples.length / 2)].ts_iso || "").slice(5, 16);
        const lastTs = String(samples[samples.length - 1].ts_iso || "").slice(5, 16);

        let polylines = "";
        seriesDefs.forEach(sd => {
            const pts = [];
            samples.forEach((s, idx) => {
                const raw = s[sd.key];
                if (raw !== null && raw !== undefined && !Number.isNaN(Number(raw))) {
                    pts.push(`${xForIdx(idx).toFixed(1)},${yForVal(Number(raw)).toFixed(1)}`);
                }
            });
            if (pts.length >= 2) {
                polylines += `<polyline fill="none" stroke="${sd.color}" stroke-width="2.2" points="${pts.join(" ")}" />`;
            }
        });

        container.innerHTML = `
            <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:auto; display:block;">
                ${gridLines}
                ${polylines}
                <text x="${padL}" y="${H - 6}" text-anchor="start" fill="#94a3b8" font-size="11">${esc(firstTs)}</text>
                <text x="${(padL + W - padR) / 2}" y="${H - 6}" text-anchor="middle" fill="#94a3b8" font-size="11">${esc(midTs)}</text>
                <text x="${W - padR}" y="${H - 6}" text-anchor="end" fill="#94a3b8" font-size="11">${esc(lastTs)}</text>
            </svg>
        `;
    }

    function renderDailySummary(dailyList) {
        const wrap = document.getElementById("ht-daily-rollup-wrap");
        if (!wrap) return;
        if (!Array.isArray(dailyList) || dailyList.length === 0) {
            wrap.innerHTML = "";
            return;
        }

        const rowsHtml = dailyList.map(d => `
            <tr style="border-bottom:1px solid rgba(148,163,184,0.15);">
                <td style="padding:6px 8px; font-weight:600;">${esc(d.date_str)}</td>
                <td style="padding:6px 8px;">${fmtNum(d.heating_delivered_kwh, 2, " kWh")}</td>
                <td style="padding:6px 8px;">${fmtNum(d.heat_loss_kwh, 2, " kWh")}</td>
                <td style="padding:6px 8px;">${fmtNum(d.hvac_elec_kwh, 2, " kWh")}</td>
                <td style="padding:6px 8px; color:var(--muted);">${d.samples_count || 0} minta</td>
            </tr>
        `).join("");

        wrap.innerHTML = `
            <div style="font-size:0.84rem; font-weight:600; margin-bottom:6px; color:var(--muted);">📅 Napi hőenergia-összesítő (elmúlt 7 nap)</div>
            <div style="overflow-x:auto;">
                <table style="width:100%; border-collapse:collapse; font-size:0.82rem;">
                    <thead>
                        <tr style="border-bottom:1px solid var(--border); text-align:left; color:var(--muted);">
                            <th style="padding:6px 8px;">Dátum</th>
                            <th style="padding:6px 8px;">Fűtőkör leadott hő</th>
                            <th style="padding:6px 8px;">Épület hőveszteség</th>
                            <th style="padding:6px 8px;">Klíma / Villamos + Fancoil</th>
                            <th style="padding:6px 8px;">Minták</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>
        `;
    }

    function buildCircuitSelectOptions(circuits, selectedIdx) {
        const sel = selectedIdx ? Number(selectedIdx) : 0;
        let html = `<option value="0" ${sel === 0 ? "selected" : ""}>— Nincs kör —</option>`;
        (circuits || []).forEach(c => {
            const idx = Number(c.circuit_index);
            const flow = c.flow_lpm !== null && c.flow_lpm !== undefined ? ` (${Number(c.flow_lpm).toFixed(1)} L/p)` : "";
            html += `<option value="${idx}" ${sel === idx ? "selected" : ""}>${idx}. kör${flow}</option>`;
        });
        return html;
    }

    function buildLevelEntityOptions(candidates, selectedEid) {
        const cur = String(selectedEid || "").trim();
        let html = `<option value="" ${!cur ? "selected" : ""}>— Automatikus (párosított / termosztát) —</option>`;
        let found = !cur;
        (candidates || []).forEach(c => {
            const eid = String(c.entity_id || "");
            const isSel = eid === cur;
            if (isSel) found = true;
            const optsTxt = Array.isArray(c.options) && c.options.length > 0 ? ` [${c.options.join("/")}]` : "";
            const stTxt = c.state ? ` • akt: ${c.state}` : "";
            html += `<option value="${esc(eid)}" ${isSel ? "selected" : ""}>${esc(c.friendly_name)}${esc(optsTxt)}${esc(stTxt)}</option>`;
        });
        if (cur && !found) {
            html += `<option value="${esc(cur)}" selected>${esc(cur)} (mentett)</option>`;
        }
        return html;
    }

    function buildPowerConfigFormHtml(cfg, prefix) {
        const est = (cfg && cfg.estimation_settings) || {
            default_ac_scop: 3.6,
            modulation_ratio: 0.6,
            electric_duty_ratio: 1.0,
            use_house_load_cap: true,
            house_base_load_w: 150,
            base_load_mode: "auto",
        };
        const fancoils = (cfg && Array.isArray(cfg.fancoils)) ? cfg.fancoils : [];
        const acUnits = (cfg && Array.isArray(cfg.ac_units)) ? cfg.ac_units : [];
        const elecUnits = (cfg && Array.isArray(cfg.electric_units)) ? cfg.electric_units : [];
        const levelCandidates = (cfg && Array.isArray(cfg.level_entity_candidates)) ? cfg.level_entity_candidates : [];
        const baseStatus = (cfg && cfg.base_load_status) || {
            house_load_online: false,
            live_house_load_w: null,
            any_ac_uses_house_cap: true,
            base_load_needed: true,
            disabled_reason: null,
            mode: est.base_load_mode || "auto",
            effective_w: est.house_base_load_w || 150,
            auto_info: (cfg && cfg.auto_base_load) || {},
        };
        const autoInfo = baseStatus.auto_info || (cfg && cfg.auto_base_load) || {};
        const baseMode = String(est.base_load_mode || baseStatus.mode || "auto").toLowerCase();
        const baseNeeded = Boolean(baseStatus.base_load_needed);
        const manualDisabled = !baseNeeded || baseMode === "auto";

        const fcRows = fancoils.length > 0
            ? fancoils.map(fc => `
                <tr style="border-bottom:1px solid rgba(148,163,184,0.15);">
                    <td style="padding:7px; font-weight:600;">
                        ${esc(fc.name)}
                        <div style="font-size:0.74rem; color:var(--muted);">ID #${fc.emitter_id} • ${fmtNum(fc.active_nominal_kw, 2, " kW")}</div>
                    </td>
                    <td style="padding:7px;">
                        <input id="${prefix}-fc-${fc.emitter_id}-s1" type="number" step="0.5" min="0" max="1000" value="${fc.speed1_w}" style="width:74px; padding:5px 7px;" />
                    </td>
                    <td style="padding:7px;">
                        <input id="${prefix}-fc-${fc.emitter_id}-s2" type="number" step="0.5" min="0" max="1000" value="${fc.speed2_w}" style="width:74px; padding:5px 7px;" />
                    </td>
                    <td style="padding:7px;">
                        <input id="${prefix}-fc-${fc.emitter_id}-s3" type="number" step="0.5" min="0" max="1000" value="${fc.speed3_w}" style="width:74px; padding:5px 7px;" />
                    </td>
                    <td style="padding:7px;">
                        <select id="${prefix}-fc-${fc.emitter_id}-def" style="padding:5px 8px;">
                            <option value="1" ${Number(fc.default_speed) === 1 ? "selected" : ""}>1. fokozat</option>
                            <option value="2" ${Number(fc.default_speed) === 2 ? "selected" : ""}>2. fokozat</option>
                            <option value="3" ${Number(fc.default_speed) === 3 ? "selected" : ""}>3. fokozat</option>
                        </select>
                    </td>
                    <td style="padding:7px; text-align:right;">
                        <button type="button" class="btn" style="padding:5px 10px; font-size:0.78rem;" onclick="DashboardHeatingTab.saveFancoilFromUi('${prefix}', ${fc.emitter_id})">💾 Mentés</button>
                    </td>
                </tr>
            `).join("")
            : `<tr><td colspan="6" style="padding:10px; color:var(--muted);">Nincs még fancoil típusú hőleadó rögzítve.</td></tr>`;

        const acRows = acUnits.length > 0
            ? acUnits.map(ac => {
                const ratioPct = Math.round(Number(ac.load_ratio || 0.6) * 100);
                const meterList = Array.isArray(ac.measured_entity_ids) ? ac.measured_entity_ids.join(", ") : "";
                const meterNotice = ac.has_power_meter
                    ? `<div style="margin-top:4px;"><span class="badge badge-central" style="font-size:0.71rem;" title="${esc(meterList)}">🟢 Valós HA mérő aktív (felülírja)</span></div>`
                    : "";
                return `
                    <tr style="border-bottom:1px solid rgba(148,163,184,0.15);">
                        <td style="padding:7px; font-weight:600;">
                            ${esc(ac.room_name)} — ${esc(ac.name)}
                            <div style="font-size:0.74rem; color:var(--muted);">Egység #${ac.link_id} • ${fmtNum(ac.nominal_kw, 2, " kW")}</div>
                            ${meterNotice}
                        </td>
                        <td style="padding:7px;">
                            <select id="${prefix}-ac-${ac.link_id}-mode" style="padding:5px 8px; max-width:230px;">
                                <option value="scop_house_cap" ${ac.calc_mode === "scop_house_cap" ? "selected" : ""}>SCOP + Házfogyasztás korlát</option>
                                <option value="fixed_ratio" ${ac.calc_mode === "fixed_ratio" ? "selected" : ""}>Fix SCOP + Terhelési arány</option>
                            </select>
                        </td>
                        <td style="padding:7px;">
                            <input id="${prefix}-ac-${ac.link_id}-scop" type="number" step="0.1" min="1.2" max="7.0" value="${ac.scop}" style="width:68px; padding:5px 7px;" />
                        </td>
                        <td style="padding:7px;">
                            <input id="${prefix}-ac-${ac.link_id}-ratio" type="number" step="5" min="10" max="100" value="${ratioPct}" style="width:68px; padding:5px 7px;" />
                        </td>
                        <td style="padding:7px; text-align:right;">
                            <button type="button" class="btn" style="padding:5px 10px; font-size:0.78rem;" onclick="DashboardHeatingTab.saveAcUnitFromUi('${prefix}', ${ac.link_id})">💾 Mentés</button>
                        </td>
                    </tr>
                `;
            }).join("")
            : `<tr><td colspan="5" style="padding:10px; color:var(--muted);">Nincs még helyiséghez rendelt klímaegység.</td></tr>`;

        const elecRows = elecUnits.length > 0
            ? elecUnits.map(el => {
                const meterList = Array.isArray(el.measured_entity_ids) ? el.measured_entity_ids.join(", ") : "";
                let statusBadge = "";
                if (el.has_power_meter) {
                    statusBadge = `<div style="margin-top:4px;"><span class="badge badge-central" style="font-size:0.71rem;" title="${esc(meterList)}">🟢 Valós HA mérő aktív (felülírja)</span></div>`;
                } else if (el.detected_level !== null && el.detected_level !== undefined) {
                    const srcTxt = el.detected_level_source === "ha_level_entity" ? "HA segédentitás" : "Termosztát fan_mode";
                    statusBadge = `<div style="margin-top:4px;"><span class="badge" style="font-size:0.71rem;" title="${esc(el.detected_level_entity_id || "")}">🎚️ Élő fokozat: ${el.detected_level}. (${srcTxt})</span></div>`;
                }
                return `
                    <tr style="border-bottom:1px solid rgba(148,163,184,0.15);">
                        <td style="padding:7px; font-weight:600; min-width:140px;">
                            ${esc(el.room_name)} — ${esc(el.name)}
                            <div style="font-size:0.74rem; color:var(--muted);">Egység #${el.link_id} • névl. ${fmtNum(el.nominal_kw, 2, " kW")}</div>
                            ${statusBadge}
                        </td>
                        <td style="padding:7px;">
                            <select id="${prefix}-el-${el.link_id}-eid" style="padding:5px 7px; max-width:230px; font-size:0.8rem;">
                                ${buildLevelEntityOptions(levelCandidates, el.level_entity_id)}
                            </select>
                        </td>
                        <td style="padding:7px;">
                            <input id="${prefix}-el-${el.link_id}-l1" type="number" step="50" min="0" max="20000" value="${el.level1_w || 0}" placeholder="1000" style="width:70px; padding:5px 6px;" title="1. fokozat teljesítménye (W)" />
                        </td>
                        <td style="padding:7px;">
                            <input id="${prefix}-el-${el.link_id}-l2" type="number" step="50" min="0" max="20000" value="${el.level2_w || 0}" placeholder="2000" style="width:70px; padding:5px 6px;" title="2. fokozat teljesítménye (W)" />
                        </td>
                        <td style="padding:7px;">
                            <input id="${prefix}-el-${el.link_id}-l3" type="number" step="50" min="0" max="20000" value="${el.level3_w || 0}" placeholder="0" style="width:66px; padding:5px 6px;" title="3. fokozat teljesítménye (W, opcionális)" />
                        </td>
                        <td style="padding:7px;">
                            <input id="${prefix}-el-${el.link_id}-man" type="number" step="50" min="0" max="20000" value="${el.manual_w || 0}" placeholder="0" style="width:70px; padding:5px 6px;" title="Manuális fix W (tartalék, 0 = névleges kW; élő fokozat felülírja)" />
                        </td>
                        <td style="padding:7px; text-align:right;">
                            <button type="button" class="btn" style="padding:5px 10px; font-size:0.78rem;" onclick="DashboardHeatingTab.saveElectricUnitFromUi('${prefix}', ${el.link_id})">💾 Mentés</button>
                        </td>
                    </tr>
                `;
            }).join("")
            : `<tr><td colspan="7" style="padding:10px; color:var(--muted);">Nincs még helyiséghez rendelt direkt elektromos fűtés (befújó, infrapanel, konvektor).</td></tr>`;

        let baseInfoHtml = "";
        if (!baseNeeded) {
            baseInfoHtml = `
                <div style="margin-bottom:10px; padding:9px 11px; border-radius:6px; border:1px solid rgba(148,163,184,0.28); background:rgba(148,163,184,0.08); font-size:0.8rem; color:var(--muted);">
                    🔒 <strong>Jelenleg letiltva:</strong> ${esc(baseStatus.disabled_reason || "Nincs szükség ház-korlát levonásra.")}
                </div>
            `;
        } else if (baseMode === "auto") {
            const liveHouseTxt = baseStatus.live_house_load_w !== null && baseStatus.live_house_load_w !== undefined
                ? ` • Élő házmérő: ${Math.round(baseStatus.live_house_load_w)} W`
                : "";
            baseInfoHtml = `
                <div id="${prefix}-est-baseinfo" style="margin-bottom:10px; padding:9px 11px; border-radius:6px; border:1px solid rgba(56,189,248,0.35); background:rgba(56,189,248,0.08); font-size:0.8rem;">
                    🤖 <strong>Aktív automatikus háttérfogyasztás: ${Math.round(baseStatus.effective_w || 0)} W</strong>${liveHouseTxt}
                    <div style="font-size:0.75rem; color:var(--muted); margin-top:2px;">${esc(autoInfo.method_label || "Nyugalmi minták 25. percentilise (akkutöltés levonása nélkül)")}</div>
                </div>
            `;
        } else {
            const liveHouseTxt = baseStatus.live_house_load_w !== null && baseStatus.live_house_load_w !== undefined
                ? ` • Élő házmérő: ${Math.round(baseStatus.live_house_load_w)} W`
                : "";
            const autoHint = autoInfo.computed_w ? ` (automatikus becslés: ${Math.round(autoInfo.computed_w)} W)` : "";
            baseInfoHtml = `
                <div id="${prefix}-est-baseinfo" style="margin-bottom:10px; padding:9px 11px; border-radius:6px; border:1px solid rgba(34,197,94,0.35); background:rgba(34,197,94,0.08); font-size:0.8rem;">
                    ✏️ <strong>Aktív kézi háttérfogyasztás: ${Math.round(est.house_base_load_w || 0)} W</strong>${liveHouseTxt}${autoHint}
                </div>
            `;
        }

        return `
            <div style="margin-bottom:18px;">
                <h3 style="margin:0 0 6px 0; font-size:0.98rem;">🌀 Fancoil Ventilátor Fokozatok (W)</h3>
                <div style="font-size:0.78rem; color:var(--muted); margin-bottom:10px;">
                    Prioritás: <strong>1. Valós HA fogyasztásmérő</strong> → <strong>2. HA fokozat-kapcsoló / fan_mode</strong> → <strong>3. Alapértelmezett fokozat</strong> (alapból 1. fokozat).
                </div>
                <div style="overflow-x:auto;">
                    <table style="width:100%; border-collapse:collapse; font-size:0.83rem;">
                        <thead>
                            <tr style="border-bottom:1px solid var(--border); text-align:left; color:var(--muted);">
                                <th style="padding:7px;">Fancoil típus</th>
                                <th style="padding:7px;">1. fok. (W)</th>
                                <th style="padding:7px;">2. fok. (W)</th>
                                <th style="padding:7px;">3. fok. (W)</th>
                                <th style="padding:7px;">Alapértelmezett</th>
                                <th style="padding:7px; text-align:right;">Művelet</th>
                            </tr>
                        </thead>
                        <tbody>${fcRows}</tbody>
                    </table>
                </div>
            </div>

            <div style="padding-top:14px; margin-bottom:18px; border-top:1px solid var(--border);">
                <h3 style="margin:0 0 6px 0; font-size:0.98rem;">❄️ Klímák Fogyasztás-számítása (Egységenként)</h3>
                <div style="font-size:0.78rem; color:var(--muted); margin-bottom:10px;">
                    Ha egy klímához valódi HA fogyasztásmérő entitás van rendelve, az <strong>automatikusan felülírja</strong> a manuális becslést. Mérő hiányában a kiválasztott számítási alap lép érvénybe (a terhelési aránynál 60% = 3/5).
                </div>
                <div style="overflow-x:auto;">
                    <table style="width:100%; border-collapse:collapse; font-size:0.83rem;">
                        <thead>
                            <tr style="border-bottom:1px solid var(--border); text-align:left; color:var(--muted);">
                                <th style="padding:7px;">Helyiség / Klíma</th>
                                <th style="padding:7px;">Számítási alap (mérő nélkül)</th>
                                <th style="padding:7px;">SCOP</th>
                                <th style="padding:7px;">Terhelés (%)</th>
                                <th style="padding:7px; text-align:right;">Művelet</th>
                            </tr>
                        </thead>
                        <tbody>${acRows}</tbody>
                    </table>
                </div>
            </div>

            <div style="padding-top:14px; margin-bottom:18px; border-top:1px solid var(--border);">
                <h3 style="margin:0 0 6px 0; font-size:0.98rem;">⚡ Elektromos Fűtések – Fokozatok & Segédentitás (Befújók, Konvektorok)</h3>
                <div style="font-size:0.78rem; color:var(--muted); margin-bottom:10px;">
                    Prioritás bekapcsolt/fűtő termosztátnál: <strong>1. Valós HA wattmérő</strong> → <strong>2. Fokozat segédentitás (pl. <code>select.*</code>) + megadott fokozat W</strong> (automatikusan felülírja a manuális/névleges értéket!) → <strong>3. Manuális W</strong> → <strong>4. Névleges kW (100%)</strong>.
                </div>
                <div style="overflow-x:auto;">
                    <table style="width:100%; border-collapse:collapse; font-size:0.83rem;">
                        <thead>
                            <tr style="border-bottom:1px solid var(--border); text-align:left; color:var(--muted);">
                                <th style="padding:7px;">Helyiség / Eszköz</th>
                                <th style="padding:7px;">Fokozat segédentitás</th>
                                <th style="padding:7px;">1. fok. (W)</th>
                                <th style="padding:7px;">2. fok. (W)</th>
                                <th style="padding:7px;">3. fok. (W)</th>
                                <th style="padding:7px;">Manuális (W)</th>
                                <th style="padding:7px; text-align:right;">Művelet</th>
                            </tr>
                        </thead>
                        <tbody>${elecRows}</tbody>
                    </table>
                </div>
            </div>

            <div style="padding-top:14px; border-top:1px solid var(--border); ${baseNeeded ? "" : "opacity:0.65;"}">
                <h3 style="margin:0 0 6px 0; font-size:0.98rem;">🏠 Nem fűtési háttérfogyasztás (levonás a házmérőből)</h3>
                <div style="font-size:0.78rem; color:var(--muted); margin-bottom:10px;">
                    A <strong>SCOP + Házfogyasztás korlát</strong> módhoz a rendszer levonja a házmérőből a fűtésmentes háttérterhelést (hűtő, router, készenlét) és az ismert fűtéseket.
                </div>
                ${baseInfoHtml}
                <div style="display:flex; align-items:flex-end; justify-content:space-between; flex-wrap:wrap; gap:12px;">
                    <div style="min-width:230px; flex:1; max-width:300px;">
                        <label style="display:block; font-size:0.78rem; color:var(--muted); margin-bottom:4px;">Háttérfogyasztás forrása</label>
                        <select id="${prefix}-est-basemode" ${baseNeeded ? "" : "disabled"} onchange="DashboardHeatingTab.onBaseModeChange('${prefix}')" style="width:100%; padding:7px 9px; box-sizing:border-box;">
                            <option value="auto" ${baseMode === "auto" ? "selected" : ""}>🤖 Automatikus (nyugalmi mintákból)</option>
                            <option value="manual" ${baseMode === "manual" ? "selected" : ""}>✏️ Kézi megadás (W)</option>
                        </select>
                    </div>
                    <div style="min-width:190px; flex:1; max-width:240px;">
                        <label id="${prefix}-est-basew-lbl" style="display:block; font-size:0.78rem; color:var(--muted); margin-bottom:4px;">
                            ${baseMode === "auto" ? "Tartalék kézi érték (W)" : "Kézi háttérfogyasztás (W)"}
                        </label>
                        <input id="${prefix}-est-basew" type="number" step="10" min="0" max="5000" value="${est.house_base_load_w}" ${manualDisabled ? "disabled" : ""} style="width:100%; padding:7px 9px; box-sizing:border-box; ${manualDisabled ? "opacity:0.55;" : ""}" />
                    </div>
                    <button type="button" class="btn" ${baseNeeded ? "" : "disabled"} onclick="DashboardHeatingTab.saveEstimationFromUi('${prefix}')">💾 Mentés</button>
                </div>
            </div>
        `;
    }

    function onBaseModeChange(prefix) {
        const modeEl = document.getElementById(`${prefix}-est-basemode`);
        const inpEl = document.getElementById(`${prefix}-est-basew`);
        const lblEl = document.getElementById(`${prefix}-est-basew-lbl`);
        if (!modeEl || !inpEl) return;

        const isAuto = modeEl.value === "auto";
        const isDisabled = modeEl.disabled || isAuto;
        inpEl.disabled = isDisabled;
        inpEl.style.opacity = isDisabled ? "0.55" : "1";
        if (lblEl) {
            lblEl.textContent = isAuto ? "Tartalék kézi érték (W)" : "Kézi háttérfogyasztás (W)";
        }
    }

    async function fetchPowerConfig() {
        const res = await fetch(`/api/dashboard/heating/power-config?_t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) {
            const errTxt = await res.text();
            throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 180)}`);
        }
        lastPowerConfig = await res.json();
        return lastPowerConfig;
    }

    async function fetchManifoldConfig(force = false) {
        if (!force && lastManifoldConfig) return lastManifoldConfig;
        const res = await fetch(`/api/dashboard/heating/manifold-links?_t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) {
            const errTxt = await res.text();
            throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 180)}`);
        }
        lastManifoldConfig = await res.json();
        return lastManifoldConfig;
    }

    function ensurePowerConfigModal() {
        let modal = document.getElementById("ht-power-config-modal");
        if (modal) return modal;

        modal = document.createElement("div");
        modal.id = "ht-power-config-modal";
        modal.style.cssText =
            "display:none; position:fixed; inset:0; z-index:2000; background:rgba(0,0,0,0.72); backdrop-filter:blur(3px); align-items:center; justify-content:center; padding:16px; box-sizing:border-box;";
        modal.addEventListener("click", (e) => {
            if (e.target === modal) closePowerConfigModal();
        });

        modal.innerHTML = `
            <div class="card" style="width:100%; max-width:980px; max-height:90vh; overflow-y:auto; margin:0; padding:20px;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:14px; padding-bottom:10px; border-bottom:1px solid var(--border);">
                    <h2 style="margin:0; border:none; padding:0;">⚙️ Fancoil, Klíma & Elektromos Fűtés Fogyasztás-beállítások</h2>
                    <button type="button" class="btn btn-secondary" style="padding:4px 10px;" onclick="DashboardHeatingTab.closePowerConfigModal()">✕</button>
                </div>
                <div id="ht-power-config-modal-body">⏳ Betöltés...</div>
            </div>
        `;
        document.body.appendChild(modal);
        return modal;
    }

    async function openPowerConfigModal(focusSection = "") {
        const modal = ensurePowerConfigModal();
        const body = document.getElementById("ht-power-config-modal-body");
        modal.style.display = "flex";
        if (body) body.innerHTML = `<div style="padding:18px; color:var(--muted);">⏳ Beállítások betöltése...</div>`;

        try {
            const cfg = await fetchPowerConfig();
            if (body) {
                body.innerHTML = buildPowerConfigFormHtml(cfg, "htmodal");
            }
            if (focusSection === "ac" && cfg.ac_units && cfg.ac_units.length > 0) {
                const firstSel = document.getElementById(`htmodal-ac-${cfg.ac_units[0].link_id}-mode`);
                if (firstSel) firstSel.focus();
            } else if (focusSection === "electric" && cfg.electric_units && cfg.electric_units.length > 0) {
                const firstSel = document.getElementById(`htmodal-el-${cfg.electric_units[0].link_id}-eid`);
                if (firstSel) firstSel.focus();
            }
        } catch (err) {
            if (body) {
                body.innerHTML = `<div style="color:#f87171;">Nem sikerült betölteni a beállításokat: ${esc(err.message)}</div>`;
            }
        }
    }

    function closePowerConfigModal() {
        const modal = document.getElementById("ht-power-config-modal");
        if (modal) modal.style.display = "none";
    }

    async function saveFancoilFromUi(prefix, emitterId) {
        const payload = {
            speed1_w: Math.max(0, parseNumInput(`${prefix}-fc-${emitterId}-s1`, 18)),
            speed2_w: Math.max(0, parseNumInput(`${prefix}-fc-${emitterId}-s2`, 32)),
            speed3_w: Math.max(0, parseNumInput(`${prefix}-fc-${emitterId}-s3`, 55)),
            default_speed: parseInt(String(parseNumInput(`${prefix}-fc-${emitterId}-def`, 1)), 10) || 1,
        };

        const res = await fetch(`/api/dashboard/heating/power-config/fancoil/${emitterId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            notify("❌ Hiba a fancoil fokozatok mentésekor!");
            return;
        }
        notify(`✅ Fancoil (#${emitterId}) fokozatok mentve (alap: ${payload.default_speed}. fokozat).`);
        await syncAllPowerConfigViews();
        await refresh();
    }

    async function saveAcUnitFromUi(prefix, linkId) {
        const modeEl = document.getElementById(`${prefix}-ac-${linkId}-mode`);
        const calcMode = modeEl ? String(modeEl.value || "scop_house_cap") : "scop_house_cap";
        const scop = Math.max(1.2, Math.min(7.0, parseNumInput(`${prefix}-ac-${linkId}-scop`, 3.6)));
        const ratioPct = Math.max(10, Math.min(100, parseNumInput(`${prefix}-ac-${linkId}-ratio`, 60)));

        const payload = {
            calc_mode: calcMode,
            scop: Number(scop.toFixed(2)),
            load_ratio: Number((ratioPct / 100).toFixed(2)),
        };

        const res = await fetch(`/api/dashboard/heating/power-config/ac/${linkId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            notify("❌ Hiba a klíma beállításainak mentésekor!");
            return;
        }
        const modeLbl = calcMode === "fixed_ratio" ? "Fix SCOP + arány" : "SCOP + Ház korlát";
        notify(`✅ Klíma (#${linkId}) mentve: ${modeLbl} (SCOP ${payload.scop}, ${ratioPct}%).`);
        await syncAllPowerConfigViews();
        await refresh();
    }

    async function saveElectricUnitFromUi(prefix, linkId) {
        const eidEl = document.getElementById(`${prefix}-el-${linkId}-eid`);
        const payload = {
            level_entity_id: eidEl ? String(eidEl.value || "").trim() : "",
            level1_w: Math.max(0, parseNumInput(`${prefix}-el-${linkId}-l1`, 0)),
            level2_w: Math.max(0, parseNumInput(`${prefix}-el-${linkId}-l2`, 0)),
            level3_w: Math.max(0, parseNumInput(`${prefix}-el-${linkId}-l3`, 0)),
            manual_w: Math.max(0, parseNumInput(`${prefix}-el-${linkId}-man`, 0)),
        };

        const res = await fetch(`/api/dashboard/heating/power-config/electric/${linkId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            notify("❌ Hiba az elektromos fűtés fokozatainak mentésekor!");
            return;
        }
        notify(`✅ Elektromos fűtés (#${linkId}) mentve (1.: ${payload.level1_w} W, 2.: ${payload.level2_w} W).`);
        await syncAllPowerConfigViews();
        await refresh();
    }

    async function saveEstimationFromUi(prefix) {
        const curEst = (lastPowerConfig && lastPowerConfig.estimation_settings) || {};
        const modeEl = document.getElementById(`${prefix}-est-basemode`);
        const baseMode = modeEl ? String(modeEl.value || "auto") : "auto";
        const baseW = Math.max(0, Math.min(5000, parseNumInput(`${prefix}-est-basew`, Number(curEst.house_base_load_w || 150))));

        const payload = {
            default_ac_scop: Number(curEst.default_ac_scop || 3.6),
            modulation_ratio: Number(curEst.modulation_ratio || 0.6),
            electric_duty_ratio: 1.0,
            use_house_load_cap: true,
            house_base_load_w: baseW,
            base_load_mode: baseMode,
        };

        const res = await fetch("/api/dashboard/heating/power-config/estimation", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            notify("❌ Hiba a háttérfogyasztás mentésekor!");
            return;
        }
        const msg = baseMode === "auto"
            ? "✅ Háttérfogyasztás módja mentve: Automatikus (nyugalmi mintákból)."
            : `✅ Kézi háttérfogyasztás mentve (${Math.round(baseW)} W).`;
        notify(msg);
        await syncAllPowerConfigViews();
        await refresh();
    }

    async function saveManifoldLink(roomEmitterId, circuitVal) {
        const parsed = parseInt(String(circuitVal || "0"), 10);
        const circuitIndex = (!Number.isNaN(parsed) && parsed > 0) ? parsed : null;

        const res = await fetch(`/api/dashboard/heating/manifold-links/${roomEmitterId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ circuit_index: circuitIndex }),
        });
        if (!res.ok) {
            notify("❌ Hiba az osztó-gyűjtő kör mentésekor!");
            return;
        }
        notify(circuitIndex ? `✅ Hőleadó hozzárendelve: ${circuitIndex}. kör.` : "✅ Osztó-gyűjtő kör-hozzárendelés törölve.");

        document.querySelectorAll(`.ht-manifold-select[data-room-emitter-id="${roomEmitterId}"]`).forEach(sel => {
            sel.value = circuitIndex ? String(circuitIndex) : "0";
        });

        try {
            await fetchManifoldConfig(true);
        } catch (_) {}
        await refresh();
    }

    async function syncAllPowerConfigViews() {
        try {
            const cfg = await fetchPowerConfig();
            const modalBody = document.getElementById("ht-power-config-modal-body");
            const modal = document.getElementById("ht-power-config-modal");
            if (modal && modal.style.display === "flex" && modalBody) {
                modalBody.innerHTML = buildPowerConfigFormHtml(cfg, "htmodal");
            }
            const settingsBody = document.getElementById("ht-settings-power-body");
            if (settingsBody) {
                settingsBody.innerHTML = buildPowerConfigFormHtml(cfg, "htset");
            }
        } catch (_) {}
    }

    // 1) Beépítés a Beállítások → Épületgépészet (HVAC) → Üzemi küszöbök & Parametrizálás alá
    async function mountIntoHvacSettingsTab(forceReload = false) {
        const settingsView = document.getElementById("view-settings");
        if (!settingsView) return;

        let anchorCard = null;
        const headings = Array.from(settingsView.querySelectorAll("h1, h2, h3, h4"));
        for (const h of headings) {
            const txt = (h.textContent || "").toLowerCase();
            if (txt.includes("üzemi küszöbök") || txt.includes("rendszer-parametrizálás")) {
                anchorCard = h.closest(".card") || h.parentElement;
                break;
            }
        }
        if (!anchorCard) return;

        let card = document.getElementById("ht-settings-power-card");
        const alreadyMounted = Boolean(card && card.isConnected);
        if (!alreadyMounted) {
            card = document.createElement("div");
            card.id = "ht-settings-power-card";
            card.className = "card";
            card.style.marginTop = "16px";
            card.innerHTML = `
                <h2 style="margin:0 0 12px 0; border:none; padding:0;">⚡ Fancoil, Klíma & Elektromos Fűtés Fogyasztás-számítása</h2>
                <div id="ht-settings-power-body">⏳ Beállítások betöltése...</div>
            `;
            anchorCard.insertAdjacentElement("afterend", card);
        }

        if (!alreadyMounted || forceReload) {
            try {
                const cfg = await fetchPowerConfig();
                const body = document.getElementById("ht-settings-power-body");
                if (body) {
                    body.innerHTML = buildPowerConfigFormHtml(cfg, "htset");
                }
            } catch (err) {
                const body = document.getElementById("ht-settings-power-body");
                if (body) {
                    body.innerHTML = `<div style="color:#f87171; font-size:0.84rem;">Hiba a betöltéskor: ${esc(err.message)}</div>`;
                }
            }
        }
    }

    // 2) Osztó-gyűjtő kör-választó beépítése a Beállítások → Helyiségek definiálása → Hőleadók kártyákba
    async function mountManifoldIntoRoomSettings(forceReload = false) {
        const settingsView = document.getElementById("view-settings");
        if (!settingsView) return;

        let roomsSectionCard = null;
        const headings = Array.from(settingsView.querySelectorAll("h1, h2, h3, h4"));
        for (const h of headings) {
            const txt = (h.textContent || "").toLowerCase();
            if (txt.includes("helyiségek definiálása")) {
                roomsSectionCard = h.closest(".card") || h.parentElement;
                break;
            }
        }
        if (!roomsSectionCard) return;

        let mData;
        try {
            mData = await fetchManifoldConfig(forceReload);
        } catch (_) {
            return;
        }

        const existingFallback = document.getElementById("ht-rooms-manifold-fallback");
        if (!mData || !mData.has_manifold || !Array.isArray(mData.circuits) || mData.circuits.length === 0) {
            roomsSectionCard.querySelectorAll(".ht-manifold-inline-wrap").forEach(el => el.remove());
            if (existingFallback) existingFallback.remove();
            return;
        }

        const circuits = mData.circuits;
        const emitters = mData.emitters || [];
        if (emitters.length === 0) {
            if (existingFallback) existingFallback.remove();
            return;
        }

        const emittersByRoom = new Map();
        emitters.forEach(em => {
            const key = String(em.room_name || "").trim().toLowerCase();
            if (!emittersByRoom.has(key)) emittersByRoom.set(key, []);
            emittersByRoom.get(key).push(em);
        });

        const matchedIds = new Set();

        const allCandidates = Array.from(roomsSectionCard.querySelectorAll("div, section"));
        const roomCards = allCandidates.filter(el => {
            if (el === roomsSectionCard) return false;
            const txt = el.textContent || "";
            if (!txt.includes("Alapterület:") || !txt.toUpperCase().includes("HŐLEADÓK")) return false;
            return !Array.from(el.children).some(ch => {
                const ct = ch.textContent || "";
                return ct.includes("Alapterület:") && ct.toUpperCase().includes("HŐLEADÓK");
            });
        });

        roomCards.forEach(rCard => {
            const firstTextNodeEl = Array.from(rCard.querySelectorAll("h2, h3, h4, strong, div")).find(el => {
                const t = (el.textContent || "").trim().toLowerCase();
                return t && emittersByRoom.has(t);
            });
            if (!firstTextNodeEl) return;

            const rKey = firstTextNodeEl.textContent.trim().toLowerCase();
            const roomEms = emittersByRoom.get(rKey) || [];
            if (roomEms.length === 0) return;

            const headerEl = Array.from(rCard.querySelectorAll("*")).find(el => {
                if (el.children.length > 2) return false;
                const t = (el.textContent || "").trim().toUpperCase();
                return t.includes("HŐLEADÓK") && (t.includes("RADIÁTOR") || t.includes("FANCOIL"));
            });
            const emCol = headerEl ? headerEl.parentElement : rCard;
            if (!emCol) return;

            const usedRows = new Set();
            roomEms.forEach(em => {
                const emId = em.room_emitter_id;
                const existingSel = emCol.querySelector(`.ht-manifold-select[data-room-emitter-id="${emId}"]`);
                if (existingSel) {
                    existingSel.innerHTML = buildCircuitSelectOptions(circuits, em.circuit_index);
                    matchedIds.add(emId);
                    return;
                }

                const emNameLow = String(em.name || "").trim().toLowerCase();
                const rowCandidates = Array.from(emCol.querySelectorAll("div, li")).filter(el => {
                    if (usedRows.has(el)) return false;
                    const t = (el.textContent || "").toLowerCase();
                    if (!t.includes(emNameLow)) return false;
                    const delBtn = Array.from(el.querySelectorAll("button")).find(b => (b.textContent || "").trim().toLowerCase() === "törlés");
                    if (!delBtn) return false;
                    return !Array.from(el.children).some(ch => (ch.textContent || "").toLowerCase().includes(emNameLow) && ch.querySelector("button"));
                });

                const targetRow = rowCandidates[0];
                if (!targetRow) return;

                usedRows.add(targetRow);
                matchedIds.add(emId);

                const wrap = document.createElement("span");
                wrap.className = "ht-manifold-inline-wrap";
                wrap.style.cssText = "display:inline-flex; align-items:center; gap:4px; margin-left:auto; margin-right:6px;";
                wrap.innerHTML = `
                    <select class="ht-manifold-select" data-room-emitter-id="${emId}"
                        title="Osztó-gyűjtő fűtőkör hozzárendelése"
                        style="padding:3px 6px; font-size:0.75rem; border-radius:5px; max-width:138px;"
                        onchange="DashboardHeatingTab.saveManifoldLink(${emId}, this.value)">
                        ${buildCircuitSelectOptions(circuits, em.circuit_index)}
                    </select>
                `;

                const firstBtn = targetRow.querySelector("button");
                if (firstBtn && firstBtn.parentElement === targetRow) {
                    targetRow.insertBefore(wrap, firstBtn);
                } else if (firstBtn && firstBtn.parentElement) {
                    firstBtn.parentElement.insertBefore(wrap, firstBtn);
                } else {
                    targetRow.appendChild(wrap);
                }
            });
        });

        if (matchedIds.size < emitters.length) {
            let fbCard = existingFallback;
            if (!fbCard) {
                fbCard = document.createElement("div");
                fbCard.id = "ht-rooms-manifold-fallback";
                fbCard.className = "card";
                fbCard.style.marginTop = "16px";
                roomsSectionCard.insertAdjacentElement("afterend", fbCard);
            }

            const rowsHtml = emitters.map(em => `
                <tr style="border-bottom:1px solid rgba(148,163,184,0.15);">
                    <td style="padding:7px; font-weight:600;">${esc(em.room_name)}</td>
                    <td style="padding:7px;">${esc(em.name)} <span style="color:var(--muted);">(${em.quantity}×)</span></td>
                    <td style="padding:7px; text-align:right;">
                        <select class="ht-manifold-select" data-room-emitter-id="${em.room_emitter_id}"
                            style="padding:5px 8px; font-size:0.82rem;"
                            onchange="DashboardHeatingTab.saveManifoldLink(${em.room_emitter_id}, this.value)">
                            ${buildCircuitSelectOptions(circuits, em.circuit_index)}
                        </select>
                    </td>
                </tr>
            `).join("");

            fbCard.innerHTML = `
                <h2 style="margin:0 0 8px 0; border:none; padding:0;">🔀 Vízoldali Hőleadók – Osztó-gyűjtő Körök Hozzárendelése</h2>
                <div style="font-size:0.78rem; color:var(--muted); margin-bottom:10px;">
                    A rendszerben aktív osztó-gyűjtő található (${circuits.length} kör). Itt adhatod meg, melyik fancoil vagy radiátor melyik körre van kötve.
                </div>
                <div style="overflow-x:auto;">
                    <table style="width:100%; border-collapse:collapse; font-size:0.84rem;">
                        <thead>
                            <tr style="border-bottom:1px solid var(--border); text-align:left; color:var(--muted);">
                                <th style="padding:7px;">Helyiség</th>
                                <th style="padding:7px;">Vízoldali hőleadó</th>
                                <th style="padding:7px; text-align:right;">Osztó-gyűjtő kör</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                </div>
            `;
        } else if (existingFallback) {
            existingFallback.remove();
        }
    }

    function scheduleSettingsMounts(forceReload = false) {
        if (settingsMountTimer) clearTimeout(settingsMountTimer);
        settingsMountTimer = setTimeout(() => {
            mountIntoHvacSettingsTab(forceReload);
            mountManifoldIntoRoomSettings(forceReload);
        }, 200);
    }

    function initSettingsBridge() {
        scheduleSettingsMounts(false);

        document.addEventListener("click", (e) => {
            const btn = e.target && e.target.closest ? e.target.closest("button") : null;
            if (!btn) return;
            const txt = (btn.textContent || "").toLowerCase();
            if (
                txt.includes("beállítások") ||
                txt.includes("gépészet") ||
                txt.includes("hvac") ||
                txt.includes("küszöb") ||
                txt.includes("parametriz") ||
                txt.includes("épület") ||
                txt.includes("helyiség") ||
                txt === "+" ||
                txt.includes("törlés") ||
                txt.includes("mentés")
            ) {
                scheduleSettingsMounts(true);
            }
        });

        const settingsView = document.getElementById("view-settings");
        if (settingsView && !settingsObserverStarted && typeof MutationObserver !== "undefined") {
            settingsObserverStarted = true;
            const obs = new MutationObserver((mutations) => {
                const ownOnly = mutations.every(m => {
                    const tgt = m.target && m.target.nodeType === 1 ? m.target : null;
                    return tgt && (
                        tgt.closest("#ht-settings-power-card") ||
                        tgt.closest("#ht-rooms-manifold-fallback") ||
                        tgt.closest(".ht-manifold-inline-wrap")
                    );
                });
                if (!ownOnly) {
                    scheduleSettingsMounts(false);
                }
            });
            obs.observe(settingsView, { childList: true, subtree: true });
        }
    }

    function setHistoryHours(hours) {
        selectedHours = hours;
        document.querySelectorAll(".ht-range-btn").forEach(btn => {
            const h = parseInt(btn.dataset.hours, 10);
            if (h === selectedHours) {
                btn.classList.remove("btn-secondary");
            } else {
                btn.classList.add("btn-secondary");
            }
        });
        refresh();
    }

    async function refresh() {
        const host = ensureLayout();
        if (!host) return;

        let res;
        try {
            res = await fetch(`/api/dashboard/heating?hours=${selectedHours}&_t=${Date.now()}`, {
                cache: "no-store",
            });
        } catch (err) {
            showErrorBanner(`Hálózati hiba a /api/dashboard/heating hívásakor: ${err.message}`);
            return;
        }

        if (!res.ok) {
            let errBody = "";
            try {
                errBody = await res.text();
            } catch (_) {}
            showErrorBanner(`HTTP ${res.status} a /api/dashboard/heating végpontról. ${errBody.slice(0, 220)}`);
            return;
        }

        showErrorBanner("");
        const d = await res.json();

        if (window.DashboardShell && typeof window.DashboardShell.setStatusText === "function") {
            window.DashboardShell.setStatusText(
                d.ha_online
                    ? `🟢 HA Élő (${d.monitored_count} szenzor) • ${d.timestamp}`
                    : `🟠 HA Offline / Nincs élő adat • ${d.timestamp}`,
                d.ha_online
            );
        }

        const buf = d.buffer || {};
        const hyd = d.hydraulics || {};
        const em = d.emitters || {};
        const th = d.thermal || {};

        // 1. KPI kártyák feltöltése
        const storedStr = buf.stored_kwh !== null && buf.stored_kwh !== undefined
            ? `${fmtNum(buf.stored_kwh, 2, " kWh")}${buf.max_capacity_kwh ? ` / ${fmtNum(buf.max_capacity_kwh, 2, " kWh")}` : ""}`
            : "— kWh";
        document.getElementById("ht-kpi-buf-main").textContent = storedStr;

        const deficitTxt = (buf.deficit_to_start_kwh && buf.deficit_to_start_kwh > 0)
            ? ` • Küszöbig hiány: ${fmtNum(buf.deficit_to_start_kwh, 2, " kWh")}`
            : "";
        const totalAboveTxt = (buf.total_above_ambient_kwh !== null && buf.total_above_ambient_kwh !== undefined)
            ? ` • Összhő (>20°C): ${fmtNum(buf.total_above_ambient_kwh, 2, " kWh")}`
            : "";
        document.getElementById("ht-kpi-buf-sub").textContent =
            `Puffer: ${fmtNum(buf.buffer_temp, 1, " °C")} (${buf.volume_l || 0} L, ${buf.charge_pct ?? 0}%)${totalAboveTxt}${deficitTxt} • Veszteség: ${buf.standby_loss_w || 0} W`;

        const bridgeMainEl = document.getElementById("ht-kpi-bridge-main");
        const bridgeSubEl = document.getElementById("ht-kpi-bridge-sub");
        const usableFloor = buf.usable_floor_c ?? buf.pump_start_temp ?? buf.min_usable_temp;

        if (buf.is_charging && (buf.stored_kwh || 0) <= 0 && buf.eta_to_usable_min !== null && buf.eta_to_usable_min !== undefined) {
            bridgeMainEl.textContent = `🔥 ~${buf.eta_to_usable_min} perc`;
            bridgeSubEl.textContent =
                `Kazán felfűtés (+${fmtNum(buf.charge_power_kw, 2, " kW")}) • Hasznos alsó határ: ${fmtNum(usableFloor, 1, " °C")} (visszatérő: ${fmtNum(buf.min_usable_temp, 1, " °C")})`;
        } else {
            bridgeMainEl.textContent = fmtHours(buf.bridge_hours_building);
            const chargeNote = buf.is_charging && buf.charge_power_kw > 0
                ? ` • Töltés: +${fmtNum(buf.charge_power_kw, 2, " kW")}`
                : "";
            bridgeSubEl.textContent =
                `Körterhelés alapján: ${fmtHours(buf.bridge_hours_circuit)} • Hasznos alsó határ: ${fmtNum(usableFloor, 1, " °C")} (visszatérő: ${fmtNum(buf.min_usable_temp, 1, " °C")})${chargeNote}`;
        }

        document.getElementById("ht-kpi-power-main").textContent = `${fmtNum(hyd.circuit_thermal_kw, 2, " kW")}`;
        const balStr = em.thermal_balance_kw !== null && em.thermal_balance_kw !== undefined
            ? `${em.thermal_balance_kw >= 0 ? "+" : ""}${em.thermal_balance_kw} kW`
            : "—";
        document.getElementById("ht-kpi-power-sub").textContent =
            `Épület veszteség: ${fmtNum(th.building_loss_kw, 2, " kW")} • Vizes: ${fmtNum(em.combined_total_kw, 2, " kW")} • Klíma/Vill. hő: ${fmtNum(em.ac_thermal_est_kw, 2, " kW")} • Mérleg: ${balStr}`;

        document.getElementById("ht-kpi-hyd-main").textContent =
            `${fmtNum(hyd.supply_temp, 1, " °C")} / ${fmtNum(hyd.return_temp, 1, " °C")}`;
        document.getElementById("ht-kpi-hyd-sub").textContent =
            `ΔT: ${fmtNum(hyd.delta_t_water, 1, " K")} • Térfogatáram: ${fmtNum(hyd.active_flow_lpm, 2, " L/perc")} (${hyd.active_circuits || 1} kör, HX: ${buf.hx_efficiency_pct || 92}%)`;

        // 2. Reteszek és osztó-gyűjtő
        const loops = Array.isArray(hyd.manifold_loops) ? hyd.manifold_loops : [];
        const hasManifold = Boolean(hyd.has_manifold) && loops.length > 0;
        const circuits = loops.map((fl, idx) => ({ circuit_index: idx + 1, flow_lpm: fl }));

        const manBadge = document.getElementById("ht-manifold-badge");
        if (manBadge) {
            manBadge.textContent = hyd.flow_source === "manifold"
                ? `🔒 Osztó-gyűjtő: ${hyd.active_circuits} kör (${loops.join(" + ")} L/perc)`
                : `✏️ Kézi térfogatáram: ${hyd.active_flow_lpm} L/perc`;
        }

        const ilGrid = document.getElementById("ht-interlocks-grid");
        if (ilGrid) {
            ilGrid.innerHTML = (d.interlocks || []).map(il => {
                const borderCol = il.active ? "rgba(34,197,94,0.45)" : "rgba(148,163,184,0.25)";
                const bgCol = il.active ? "rgba(34,197,94,0.10)" : "rgba(15,23,42,0.45)";
                let srcTag = "✏️ Statikus küszöb";
                if (il.mode === "thermostat") srcTag = "🎛️ HA Termosztát";
                else if (il.mode === "trend") srcTag = "📈 Puffer trend";

                return `
                    <div style="background:${bgCol}; border:1px solid ${borderCol}; border-radius:8px; padding:12px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
                            <strong style="font-size:0.9rem;">${esc(il.title)}</strong>
                            <span class="badge ${il.active ? "badge-central" : ""}">${il.active ? "🟢" : "⚪"} ${esc(il.status_text)}</span>
                        </div>
                        <div style="font-size:0.8rem; color:var(--muted);">${esc(il.detail)}</div>
                        <div style="font-size:0.74rem; color:var(--accent, #38bdf8); margin-top:4px;">Forrás: ${srcTag}</div>
                    </div>
                `;
            }).join("");
        }

        const actBar = document.getElementById("ht-actuators-bar");
        if (actBar) {
            const acts = d.actuators || [];
            actBar.innerHTML = acts.length > 0
                ? acts.map(a => `<span class="badge" style="padding:5px 9px;">${esc(a.icon)} ${esc(a.name)}: <strong>${esc(a.state)}</strong></span>`).join("")
                : `<span style="font-size:0.82rem; color:var(--muted);">Nincs külön kazán/szivattyú/relé entitás hozzárendelve.</span>`;
        }

        // 3. TÁBLÁZAT 1: Vízoldali hőleadók
        const totEl = document.getElementById("ht-emitters-totals");
        if (totEl) {
            totEl.textContent = `Aktív: ${fmtNum(em.active_total_kw, 2, " kW")} • Nyugalmi: ${fmtNum(em.passive_total_kw, 2, " kW")} • Összesen: ${fmtNum(em.combined_total_kw, 2, " kW")}`;
        }

        const circuitTh = document.getElementById("ht-em-col-circuit");
        if (circuitTh) {
            circuitTh.style.display = hasManifold ? "" : "none";
        }

        const tbody = document.getElementById("ht-emitters-tbody");
        if (tbody) {
            const items = em.items || [];
            const colSpan = hasManifold ? 7 : 6;
            if (items.length === 0) {
                tbody.innerHTML = `<tr><td colspan="${colSpan}" style="padding:12px; color:var(--muted);">Még nincs helyiséghez rendelt hőleadó a Beállítások → Épület & Helyiségek fülön.</td></tr>`;
            } else {
                tbody.innerHTML = items.map(it => {
                    const roomTempTxt = it.room_temp !== null && it.room_temp !== undefined ? `${it.room_temp} °C` : "—";
                    const tgtTxt = it.target_temp !== null && it.target_temp !== undefined ? ` / cél: ${it.target_temp} °C` : "";
                    const kwHighlight = it.current_kw > 0 ? "color:var(--accent, #38bdf8); font-weight:700;" : "color:var(--muted);";

                    const circuitTd = hasManifold
                        ? `<td style="padding:8px;">
                               <select class="ht-manifold-select" data-room-emitter-id="${it.link_id}"
                                   style="padding:3px 6px; font-size:0.78rem; border-radius:5px;"
                                   onchange="DashboardHeatingTab.saveManifoldLink(${it.link_id}, this.value)">
                                   ${buildCircuitSelectOptions(circuits, it.manifold_circuit)}
                               </select>
                           </td>`
                        : "";

                    return `
                        <tr style="border-bottom:1px solid rgba(148,163,184,0.15);">
                            <td style="padding:8px; font-weight:600;">${esc(it.room_name)}</td>
                            <td style="padding:8px;">${esc(it.name)} <span style="color:var(--muted);">(${it.quantity}×)</span></td>
                            ${circuitTd}
                            <td style="padding:8px;">${esc(translateMode(it.mode))}</td>
                            <td style="padding:8px;">${roomTempTxt}${tgtTxt}</td>
                            <td style="padding:8px; ${kwHighlight}">${fmtNum(it.current_kw, 2, " kW")}</td>
                            <td style="padding:8px; color:var(--muted);">${fmtNum(it.nominal_active_kw, 2, " kW")} / ${fmtNum(it.nominal_passive_kw, 2, " kW")}</td>
                        </tr>
                    `;
                }).join("");
            }
        }

        // 4. TÁBLÁZAT 2 (KÖZÉPEN): Fancoilok elektromos fogyasztása
        const fcCard = document.getElementById("ht-fancoil-elec-card");
        const fcTotEl = document.getElementById("ht-fancoil-elec-totals");
        const fcTbody = document.getElementById("ht-fancoil-elec-tbody");
        const fcItems = em.fancoil_electric_items || [];

        if (fcTotEl) {
            fcTotEl.textContent = `Össz ventilátor: ${fmtNum(em.fancoil_fan_power_w || 0, 1, " W")}`;
        }
        if (fcTbody) {
            if (fcItems.length === 0) {
                if (fcCard) fcCard.style.display = "none";
            } else {
                if (fcCard) fcCard.style.display = "block";
                fcTbody.innerHTML = fcItems.map(fc => {
                    const isRun = Number(fc.fan_power_w || 0) > 0;
                    const spdText = Number(fc.active_speed || 0) > 0
                        ? `🟢 ${fc.active_speed}. fokozat <span style="color:var(--muted);">(alap: ${fc.default_speed}.)</span>`
                        : `⚪ Áll <span style="color:var(--muted);">(alap: ${fc.default_speed}.)</span>`;
                    const wStyle = isRun ? "color:var(--accent, #38bdf8); font-weight:700;" : "color:var(--muted);";
                    const srcBadgeCls = fc.source === "measured_sensor" ? "badge badge-central" : "badge";

                    return `
                        <tr style="border-bottom:1px solid rgba(148,163,184,0.15);">
                            <td style="padding:8px; font-weight:600;">${esc(fc.room_name)}</td>
                            <td style="padding:8px;">${esc(fc.name)} <span style="color:var(--muted);">(${fc.quantity}×)</span></td>
                            <td style="padding:8px;">${spdText}</td>
                            <td style="padding:8px; color:var(--muted);">${fmtNum(fc.speed1_w, 0)} W / ${fmtNum(fc.speed2_w, 0)} W / ${fmtNum(fc.speed3_w, 0)} W</td>
                            <td style="padding:8px; ${wStyle}">${fmtNum(fc.fan_power_w, 1, " W")}</td>
                            <td style="padding:8px;"><span class="${srcBadgeCls}" style="font-size:0.75rem;">${esc(fc.source_label)}</span></td>
                        </tr>
                    `;
                }).join("");
            }
        }

        // 5. TÁBLÁZAT 3: Helyi kiegészítő hőtermelők (Klímák, Elektromos fűtések)
        const gensCard = document.getElementById("ht-local-gens-card");
        const gensTotEl = document.getElementById("ht-local-gens-totals");
        const gensTbody = document.getElementById("ht-local-gens-tbody");
        const localGens = em.local_generators || [];

        if (gensTotEl) {
            gensTotEl.textContent =
                `Villamos: ${fmtNum(em.hvac_gen_power_w || 0, 0, " W")} (${fmtNum(em.electric_heating_kw || 0, 2, " kW")}) • Becsült hő: ${fmtNum(em.ac_thermal_est_kw || 0, 2, " kW")}`;
        }
        if (gensTbody) {
            if (localGens.length === 0) {
                if (gensCard) gensCard.style.display = "none";
            } else {
                if (gensCard) gensCard.style.display = "block";
                gensTbody.innerHTML = localGens.map(g => {
                    const roomTempTxt = g.room_temp !== null && g.room_temp !== undefined ? `${g.room_temp} °C` : "—";
                    const tgtTxt = g.target_temp !== null && g.target_temp !== undefined ? ` / cél: ${g.target_temp} °C` : "";
                    const elecW = Number(g.estimated_elec_w || 0);
                    const elecKw = Number(g.estimated_elec_kw || 0);
                    const elecHighlight = elecW > 0 ? "color:var(--accent, #38bdf8); font-weight:700;" : "color:var(--muted);";
                    const elecTxt = elecW > 0
                        ? `${Math.round(elecW)} W <span style="font-weight:400; color:var(--muted);">(${fmtNum(elecKw, 2, " kW")})</span>`
                        : "0 W";
                    const srcCls = g.has_power_meter || g.is_heating ? "badge badge-central" : "badge";
                    const lvlHint = (g.kind === "electric" && g.active_level)
                        ? ` <span style="font-size:0.75rem; color:var(--muted);">(${g.active_level}. fok.)</span>`
                        : "";

                    return `
                        <tr style="border-bottom:1px solid rgba(148,163,184,0.15);">
                            <td style="padding:8px; font-weight:600;">${esc(g.room_name)}</td>
                            <td style="padding:8px;">${esc(g.name)} <span style="font-size:0.76rem; color:var(--muted);">(${esc(translateGenKind(g.kind))})</span></td>
                            <td style="padding:8px;">${esc(translateGenState(g.state))}${lvlHint}</td>
                            <td style="padding:8px;">${roomTempTxt}${tgtTxt}</td>
                            <td style="padding:8px; ${elecHighlight}">${elecTxt}</td>
                            <td style="padding:8px;">
                                <span style="${g.current_kw > 0 ? "font-weight:600;" : "color:var(--muted);"}">${fmtNum(g.current_kw, 2, " kW")}</span>
                                <span style="color:var(--muted);"> / ${fmtNum(g.nominal_kw, 2, " kW")}</span>
                            </td>
                            <td style="padding:8px;"><span class="${srcCls}" style="font-size:0.75rem;">${esc(g.source_label)}</span></td>
                        </tr>
                    `;
                }).join("");
            }
        }

        // 6. Grafikon és napi összesítő
        const hist = d.history || {};
        renderSvgChart(hist.samples || []);
        renderDailySummary(hist.daily_summary || []);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initSettingsBridge);
    } else {
        initSettingsBridge();
    }

    return {
        refresh,
        setHistoryHours,
        openPowerConfigModal,
        closePowerConfigModal,
        saveFancoilFromUi,
        saveAcUnitFromUi,
        saveElectricUnitFromUi,
        saveEstimationFromUi,
        onBaseModeChange,
        saveManifoldLink,
        mountIntoHvacSettingsTab,
        mountManifoldIntoRoomSettings,
    };
})();
