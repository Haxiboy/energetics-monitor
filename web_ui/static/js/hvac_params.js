window.HvacParamsModule = (() => {
    let initialized = false;
    let hasManifold = false;
    let cachedState = null;
    let buildingObserver = null;
    let isAnnotating = false;
    let refreshTimer = null;
    let lastFetchTs = 0;

    function esc(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function buildCardHtml() {
        return `
            <div id="hvac-math-params-card" class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; border-bottom:1px solid var(--border); padding-bottom:10px; margin-bottom:14px;">
                    <h2 style="border:none; margin:0; padding:0;">⚙️ Üzemi Küszöbök és Rendszer-parametrizálás</h2>
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        <button type="button" class="btn btn-secondary" onclick="HvacParamsModule.recalibrate()">🧮 Újrakalkulálás most</button>
                        <button type="button" class="btn" onclick="HvacParamsModule.save()">💾 Beállítások mentése</button>
                    </div>
                </div>
                <p style="font-size:0.85rem; color:var(--muted); margin-top:0; margin-bottom:14px;">
                    A küszöbértékek megadhatók fix számként, vagy ráköthetők egy Home Assistant <code>climate.*</code> termosztátra (pl. <code>generic_thermostat</code>), amelynek élő célhőmérsékletét és kapcsolási állapotát a motor automatikusan átveszi.
                </p>

                <div id="hp-active-math-status" style="background:rgba(14,165,233,0.10); border:1px solid rgba(14,165,233,0.35); border-radius:8px; padding:12px 14px; font-size:0.85rem; margin-bottom:16px;">
                    ⏳ Kalkulált rendszerértékek betöltése...
                </div>

                <!-- 1. PUFFER SZIVATTYÚ INDÍTÁS (HIBRID) -->
                <h3 style="font-size:0.95rem; margin:0 0 10px 0; color:var(--accent, #38bdf8);">🛢️ Puffer Szivattyú Indítás és Üzemi Tartomány</h3>
                <div class="grid-3" style="margin-bottom:8px;">
                    <div class="field">
                        <label>Puffer szivattyú küszöb forrása</label>
                        <select id="hp-pump-mode" onchange="HvacParamsModule.syncHybridControls()">
                            <option value="static">✏️ Statikus hőmérséklet (°C)</option>
                            <option value="thermostat">🎛️ HA Termosztát (climate.*)</option>
                        </select>
                    </div>
                    <div class="field" id="hp-pump-entity-wrap" style="display:none;">
                        <label>Puffer indító termosztát entitás</label>
                        <select id="hp-pump-entity"></select>
                    </div>
                    <div class="field">
                        <label id="hp-pump-temp-label">Puffer szivattyú bekapcsolás (°C)</label>
                        <input type="number" step="0.1" id="hp-buffer-pump-start" placeholder="34.0">
                    </div>
                    <div class="field">
                        <label>Puffer max. üzemi hőmérséklet / 100% (°C)</label>
                        <input type="number" step="0.5" id="hp-buffer-max-temp" placeholder="80.0">
                    </div>
                </div>
                <div id="hp-pump-live-hint" style="display:none; font-size:0.82rem; padding:7px 10px; border-radius:6px; background:rgba(34,197,94,0.10); border:1px solid rgba(34,197,94,0.30); margin-bottom:16px;"></div>

                <!-- 2. HASZNOS VISSZATÉRŐ / HŐLEADÓ ENGEDÉLYEZÉS (HIBRID) -->
                <h3 style="font-size:0.95rem; margin:14px 0 10px 0; color:var(--accent, #38bdf8);">🌡️ Hasznos Visszatérő / Hőleadó (Fancoil) Retesz</h3>
                <div class="grid-3" style="margin-bottom:8px;">
                    <div class="field">
                        <label>Visszatérő retesz forrása</label>
                        <select id="hp-return-mode" onchange="HvacParamsModule.syncHybridControls()">
                            <option value="static">✏️ Statikus hőmérséklet (°C)</option>
                            <option value="thermostat">🎛️ HA Termosztát (climate.*)</option>
                        </select>
                    </div>
                    <div class="field" id="hp-return-entity-wrap" style="display:none;">
                        <label>Visszatérő / hőleadó retesz termosztát</label>
                        <select id="hp-return-entity"></select>
                    </div>
                    <div class="field">
                        <label id="hp-return-temp-label">Hasznos visszatérő / hőleadó indítás (°C)</label>
                        <input type="number" step="0.1" id="hp-min-usable-return" placeholder="29.0">
                    </div>
                </div>
                <div id="hp-return-live-hint" style="display:none; font-size:0.82rem; padding:7px 10px; border-radius:6px; background:rgba(34,197,94,0.10); border:1px solid rgba(34,197,94,0.30); margin-bottom:16px;"></div>

                <!-- 3. KAZÁN–PUFFER TÖLTÉS ÉS PRIMER KÖR (HIBRID) -->
                <h3 style="font-size:0.95rem; margin:14px 0 10px 0; color:var(--accent, #38bdf8);">🪵 Kazán–Puffer Töltés és Primer Kör</h3>
                <div class="grid-3" style="margin-bottom:8px;">
                    <div class="field">
                        <label>Kazán töltési vezérlés forrása</label>
                        <select id="hp-boiler-mode" onchange="HvacParamsModule.syncHybridControls()">
                            <option value="static">✏️ Statikus ΔT küszöb (K)</option>
                            <option value="thermostat">🎛️ HA Termosztát (climate.*)</option>
                        </select>
                    </div>
                    <div class="field" id="hp-boiler-entity-wrap" style="display:none;">
                        <label>Kazán / primer töltés termosztát</label>
                        <select id="hp-boiler-entity"></select>
                    </div>
                    <div class="field">
                        <label id="hp-boiler-dt-label">Min. töltési ΔT kazán–puffer között (K)</label>
                        <input type="number" step="0.1" id="hp-min-dt" placeholder="3.0">
                    </div>
                    <div class="field">
                        <label>Primer (kazán–puffer) térfogatáram (L/perc, opcionális)</label>
                        <input type="number" step="0.1" id="hp-primary-flow" placeholder="12.0">
                    </div>
                    <div class="field">
                        <label>Fő hőtermelő névleges teljesítmény (kW)</label>
                        <input type="number" step="0.5" id="hp-boiler-kw" placeholder="12.0">
                    </div>
                </div>
                <div id="hp-boiler-live-hint" style="display:none; font-size:0.82rem; padding:7px 10px; border-radius:6px; background:rgba(34,197,94,0.10); border:1px solid rgba(34,197,94,0.30); margin-bottom:16px;"></div>

                <!-- 4. FŰTŐKÖRI TÉRFOGATÁRAM: OSZTÓ-GYŰJTŐ ESETÉN LETILTVA ÉS LESZÜRKÍTVE -->
                <div id="hp-flow-section" style="margin-top:14px; padding-top:14px; border-top:1px solid var(--border);">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
                        <h3 id="hp-flow-section-title" style="font-size:0.95rem; margin:0; color:var(--accent, #38bdf8);">💧 Fűtőköri Térfogatáram és Körök</h3>
                        <span id="hp-flow-source-badge" class="badge">Kézi megadás</span>
                    </div>
                    <div id="hp-manifold-banner" style="display:none; background:rgba(34,197,94,0.12); border:1px solid rgba(34,197,94,0.35); border-radius:8px; padding:10px 12px; font-size:0.84rem; margin-bottom:12px;"></div>
                    <div class="grid-3">
                        <div class="field">
                            <label id="hp-circuit-flow-label">Fűtőköri térfogatáram / kör (L/perc)</label>
                            <input type="number" step="0.1" id="hp-circuit-flow" placeholder="6.0">
                        </div>
                        <div class="field">
                            <label id="hp-circuits-count-label">Aktív párhuzamos fűtőkörök száma (db)</label>
                            <input type="number" step="1" min="1" id="hp-circuits-count" placeholder="1">
                        </div>
                        <div class="field">
                            <label>Eredő aktív fűtőköri térfogatáram (L/perc)</label>
                            <input type="text" id="hp-total-active-flow" disabled style="opacity:0.65; cursor:not-allowed; font-weight:600;">
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    function injectCard() {
        const mepContainer = document.getElementById("cat-mep");
        if (!mepContainer) return false;
        if (document.getElementById("hvac-math-params-card")) return true;

        const children = Array.from(mepContainer.children);
        const tabBar = children.find(el => el.querySelectorAll("button").length >= 2);

        if (tabBar) {
            const existingBtns = Array.from(tabBar.querySelectorAll("button"));
            const templateBtn = existingBtns[0];

            const newBtn = document.createElement("button");
            newBtn.type = "button";
            newBtn.id = "mep-subbtn-thresholds";
            newBtn.className = templateBtn ? templateBtn.className.replace(/\bactive\b/g, "").trim() : "sub-tab";
            newBtn.textContent = "🧮 Üzemi küszöbök & Parametrizálás";
            tabBar.appendChild(newBtn);

            const subPanel = document.createElement("div");
            subPanel.id = "mep-sub-thresholds";
            subPanel.style.display = "none";
            subPanel.innerHTML = buildCardHtml();
            mepContainer.appendChild(subPanel);

            existingBtns.forEach(btn => {
                btn.addEventListener("click", () => {
                    subPanel.style.display = "none";
                    newBtn.classList.remove("active");
                });
            });

            newBtn.addEventListener("click", () => {
                Array.from(tabBar.querySelectorAll("button")).forEach(b => b.classList.remove("active"));
                newBtn.classList.add("active");

                Array.from(mepContainer.children).forEach(child => {
                    if (child !== tabBar && child.tagName === "DIV") {
                        child.style.display = (child === subPanel) ? "block" : "none";
                    }
                });
                load();
            });
        } else {
            mepContainer.insertAdjacentHTML("beforeend", buildCardHtml());
        }

        return true;
    }

    function populateClimateSelect(selectId, candidates, selectedEntityId) {
        const sel = document.getElementById(selectId);
        if (!sel) return;

        const list = Array.isArray(candidates) ? [...candidates] : [];
        const cleanSel = String(selectedEntityId || "").trim();
        if (cleanSel && !list.some(c => c.entity_id === cleanSel)) {
            list.unshift({ entity_id: cleanSel, label: `${cleanSel} (Mentett)` });
        }

        let html = `<option value="">— Válassz HA termosztátot —</option>`;
        list.forEach(c => {
            const isSel = c.entity_id === cleanSel ? " selected" : "";
            html += `<option value="${esc(c.entity_id)}"${isSel}>${esc(c.label)}</option>`;
        });
        sel.innerHTML = html;
    }

    function setInputLocked(inputEl, locked) {
        if (!inputEl) return;
        inputEl.disabled = locked;
        inputEl.style.opacity = locked ? "0.5" : "1";
        inputEl.style.cursor = locked ? "not-allowed" : "";
    }

    function renderThermostatHint(hintId, mode, resolvedObj, unitStr) {
        const hintEl = document.getElementById(hintId);
        if (!hintEl) return;

        if (mode !== "thermostat") {
            hintEl.style.display = "none";
            return;
        }

        hintEl.style.display = "block";
        if (resolvedObj && resolvedObj.mode === "thermostat" && resolvedObj.entity_id) {
            const curPart = (resolvedObj.current_temp !== null && resolvedObj.current_temp !== undefined)
                ? ` • Mért érték: <strong>${resolvedObj.current_temp} ${unitStr}</strong>`
                : "";
            const actBadge = resolvedObj.is_active ? "🟢 Aktív (heating/on)" : `⚪ Készenlét (${esc(resolvedObj.hvac_action || resolvedObj.state)})`;
            const onlineIcon = resolvedObj.online ? "🔒" : "⚠️ Offline —";
            hintEl.innerHTML = `
                ${onlineIcon} <strong>HA Termosztát vezérlés (${esc(resolvedObj.friendly_name || resolvedObj.entity_id)}):</strong>
                Célküszöb: <strong>${resolvedObj.effective_value} ${unitStr}</strong>${curPart} • Állapot: <strong>${actBadge}</strong>
            `;
        } else {
            hintEl.innerHTML = `ℹ️ Válassz ki egy <code>climate.*</code> termosztát entitást és mentsd el — amíg nincs kiválasztva, a tartalék kézi érték érvényes.`;
        }
    }

    function syncHybridControls() {
        const resolved = (cachedState && cachedState.resolved_thresholds) || {};

        const pumpMode = document.getElementById("hp-pump-mode")?.value || "static";
        const pumpWrap = document.getElementById("hp-pump-entity-wrap");
        const pumpInp = document.getElementById("hp-buffer-pump-start");
        const pumpLbl = document.getElementById("hp-pump-temp-label");
        if (pumpWrap) pumpWrap.style.display = pumpMode === "thermostat" ? "block" : "none";
        setInputLocked(pumpInp, pumpMode === "thermostat");
        if (pumpLbl) {
            pumpLbl.textContent = pumpMode === "thermostat"
                ? "Tartalék küszöb offline esetre (°C)"
                : "Puffer szivattyú bekapcsolás (°C)";
        }
        renderThermostatHint("hp-pump-live-hint", pumpMode, resolved.pump_start, "°C");

        const retMode = document.getElementById("hp-return-mode")?.value || "static";
        const retWrap = document.getElementById("hp-return-entity-wrap");
        const retInp = document.getElementById("hp-min-usable-return");
        const retLbl = document.getElementById("hp-return-temp-label");
        if (retWrap) retWrap.style.display = retMode === "thermostat" ? "block" : "none";
        setInputLocked(retInp, retMode === "thermostat");
        if (retLbl) {
            retLbl.textContent = retMode === "thermostat"
                ? "Tartalék visszatérő küszöb (°C)"
                : "Hasznos visszatérő / hőleadó indítás (°C)";
        }
        renderThermostatHint("hp-return-live-hint", retMode, resolved.min_usable_return, "°C");

        const boilMode = document.getElementById("hp-boiler-mode")?.value || "static";
        const boilWrap = document.getElementById("hp-boiler-entity-wrap");
        const boilInp = document.getElementById("hp-min-dt");
        const boilLbl = document.getElementById("hp-boiler-dt-label");
        if (boilWrap) boilWrap.style.display = boilMode === "thermostat" ? "block" : "none";
        setInputLocked(boilInp, boilMode === "thermostat");
        if (boilLbl) {
            boilLbl.textContent = boilMode === "thermostat"
                ? "Tartalék töltési küszöb (K/°C)"
                : "Min. töltési ΔT kazán–puffer között (K)";
        }
        renderThermostatHint("hp-boiler-live-hint", boilMode, resolved.boiler_charge, "°C");
    }

    function updateTotalFlowPreview() {
        const flowInp = document.getElementById("hp-circuit-flow");
        const countInp = document.getElementById("hp-circuits-count");
        const totInp = document.getElementById("hp-total-active-flow");
        if (!flowInp || !countInp || !totInp) return;

        const f = parseFloat(String(flowInp.value).replace(",", ".")) || 0;
        const c = parseInt(countInp.value, 10) || 1;
        totInp.value = `${(f * c).toFixed(2)} L/perc`;
    }

    function applyStateToForm(thresholds, calibrated, climateEntities, resolvedThresholds) {
        const flowInp = document.getElementById("hp-circuit-flow");
        const countInp = document.getElementById("hp-circuits-count");
        const totInp = document.getElementById("hp-total-active-flow");
        const bannerEl = document.getElementById("hp-manifold-banner");
        const sourceBadge = document.getElementById("hp-flow-source-badge");
        const statusBox = document.getElementById("hp-active-math-status");

        document.getElementById("hp-buffer-pump-start").value = thresholds.buffer_pump_start_temp ?? 34.0;
        document.getElementById("hp-min-usable-return").value = thresholds.min_usable_return_temp ?? 29.0;
        document.getElementById("hp-buffer-max-temp").value = thresholds.buffer_max_temp ?? 80.0;
        document.getElementById("hp-min-dt").value = thresholds.min_useful_dt_k ?? 3.0;
        document.getElementById("hp-primary-flow").value = thresholds.primary_flow_lpm ?? 12.0;
        document.getElementById("hp-boiler-kw").value = thresholds.boiler_nominal_kw ?? 12.0;

        document.getElementById("hp-pump-mode").value = thresholds.pump_threshold_mode || "static";
        document.getElementById("hp-return-mode").value = thresholds.return_threshold_mode || "static";
        document.getElementById("hp-boiler-mode").value = thresholds.boiler_threshold_mode || "static";

        populateClimateSelect("hp-pump-entity", climateEntities, thresholds.pump_threshold_entity_id);
        populateClimateSelect("hp-return-entity", climateEntities, thresholds.return_threshold_entity_id);
        populateClimateSelect("hp-boiler-entity", climateEntities, thresholds.boiler_threshold_entity_id);

        syncHybridControls();

        hasManifold = Boolean(calibrated && calibrated.has_manifold_flow);

        let activeTotalFlow = 0;
        let activeCircuits = 1;
        let perLoopAvg = 0;

        if (hasManifold) {
            activeCircuits = Number(calibrated.manifold_circuits_count) || 1;
            activeTotalFlow = Number(calibrated.manifold_total_flow_lpm) || 0;
            perLoopAvg = Number((activeTotalFlow / Math.max(1, activeCircuits)).toFixed(2));

            flowInp.value = perLoopAvg;
            countInp.value = activeCircuits;
            totInp.value = `${activeTotalFlow.toFixed(2)} L/perc (Osztó-gyűjtőből)`;

            setInputLocked(flowInp, true);
            setInputLocked(countInp, true);

            sourceBadge.textContent = "🔒 Osztó-gyűjtőből zárolva";
            sourceBadge.className = "badge badge-central";

            const loops = Array.isArray(calibrated.manifold_loops) ? calibrated.manifold_loops : [];
            const loopsDetail = loops.length > 0
                ? ` (${loops.map((v, idx) => `${idx + 1}. kör: ${v} L/perc`).join(", ")})`
                : "";

            bannerEl.style.display = "block";
            bannerEl.innerHTML = `
                🔒 <strong>Osztó-gyűjtő aktív a rendszerben:</strong> <strong>${activeCircuits} fűtőkör</strong>, összesített térfogatáram: <strong>${activeTotalFlow.toFixed(2)} L/perc</strong>${esc(loopsDetail)}.<br>
                <span style="color:var(--muted);">A számítási motor automatikusan az osztó-gyűjtő adataival dolgozik, ezért a kézi bevitel letiltásra került.</span>
            `;
        } else {
            perLoopAvg = Number(thresholds.heating_circuit_flow_lpm) || 6.0;
            activeCircuits = Number(thresholds.active_circuits_count) || 1;
            activeTotalFlow = Number((perLoopAvg * activeCircuits).toFixed(2));

            flowInp.value = perLoopAvg;
            countInp.value = activeCircuits;
            totInp.value = `${activeTotalFlow.toFixed(2)} L/perc`;

            setInputLocked(flowInp, false);
            setInputLocked(countInp, false);

            flowInp.oninput = updateTotalFlowPreview;
            countInp.oninput = updateTotalFlowPreview;

            sourceBadge.textContent = "✏️ Kézi bevitel aktív";
            sourceBadge.className = "badge";
            bannerEl.style.display = "none";
        }

        if (statusBox && calibrated) {
            const hTot = calibrated.h_total_wk ?? 0;
            const hEnv = calibrated.h_envelope_wk ?? 0;
            const hWin = calibrated.h_windows_wk ?? 0;
            const hVent = calibrated.h_ventilation_wk ?? 0;
            const tau = calibrated.building_time_constant_h ?? 0;
            const bufVol = calibrated.buffer_volume_l ?? 0;
            const cpVal = calibrated.specific_heat_kj_kgk ?? 4.186;
            const flowSourceTxt = hasManifold ? "Osztó-gyűjtő komponensből" : "Kézi beállításból";

            const resPump = (resolvedThresholds && resolvedThresholds.pump_start) || {};
            const resRet = (resolvedThresholds && resolvedThresholds.min_usable_return) || {};
            const effPumpStr = resPump.effective_value !== undefined
                ? `${resPump.effective_value} °C (${resPump.mode === "thermostat" ? "HA termosztát" : "statikus"})`
                : `${thresholds.buffer_pump_start_temp ?? 34} °C`;
            const effRetStr = resRet.effective_value !== undefined
                ? `${resRet.effective_value} °C (${resRet.mode === "thermostat" ? "HA termosztát" : "statikus"})`
                : `${thresholds.min_usable_return_temp ?? 29} °C`;

            statusBox.innerHTML = `
                <div style="font-weight:700; margin-bottom:6px; color:var(--accent, #38bdf8);">
                    📊 Jelenleg érvényben lévő számított rendszeradatok ${calibrated.updated_at ? `(frissítve: ${esc(calibrated.updated_at)})` : ""}:
                </div>
                <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap:8px;">
                    <div>• <strong>Teljes ház hővesztesége:</strong> <span style="font-weight:700;">${hTot} W/K</span><br>
                        <span style="font-size:0.78rem; color:var(--muted);">(Burok: ${hEnv} + Nyílászárók: ${hWin} + Szellőzés: ${hVent} W/K)</span>
                    </div>
                    <div>• <strong>Aktív fűtőköri térfogatáram:</strong> <span style="font-weight:700;">${activeTotalFlow.toFixed(2)} L/perc</span> (${activeCircuits} kör)<br>
                        <span style="font-size:0.78rem; color:var(--muted);">Forrás: ${flowSourceTxt}</span>
                    </div>
                    <div>• <strong>Aktív küszöbök & Puffer:</strong> <span style="font-weight:700;">${bufVol} L</span> • τ = <strong>${tau} óra</strong><br>
                        <span style="font-size:0.78rem; color:var(--muted);">Szivattyú: ${esc(effPumpStr)} • Visszatérő: ${esc(effRetStr)} • Fajhő: ${cpVal}</span>
                    </div>
                </div>
            `;
        }
    }

    function findRoomContainer(subtitleEl) {
        let cur = subtitleEl.parentElement;
        while (cur && cur.id !== "cat-building") {
            const subCount = Array.from(cur.querySelectorAll("div, p, span")).filter(
                el => !el.querySelector("div, p") && el.textContent.includes("Alapterület:")
            ).length;
            if (subCount === 1 && cur.textContent.includes("NYÍLÁSZÁRÓK")) {
                return cur;
            }
            cur = cur.parentElement;
        }
        return subtitleEl.parentElement;
    }

    function annotateBuildingAndRooms() {
        if (!cachedState || isAnnotating) return;
        const buildingRoot = document.getElementById("cat-building");
        if (!buildingRoot) return;

        isAnnotating = true;
        if (buildingObserver) {
            buildingObserver.disconnect();
        }

        try {
            const cal = cachedState.calibrated || {};
            const roomsList = cachedState.rooms || [];
            const openingsList = cachedState.openings || [];

            const roomsByName = Object.fromEntries(
                roomsList.map(r => [String(r.room_name || "").trim().toLowerCase(), r])
            );

            const firstCard = buildingRoot.querySelector(".card");
            if (firstCard && (cal.h_total_wk || 0) > 0) {
                let bBadge = document.getElementById("building-total-wk-badge");
                if (!bBadge) {
                    bBadge = document.createElement("div");
                    bBadge.id = "building-total-wk-badge";
                    bBadge.style.cssText = "margin-top:12px; padding:10px 12px; border-radius:8px; background:rgba(14,165,233,0.10); border:1px solid rgba(14,165,233,0.35); font-size:0.85rem;";
                    firstCard.appendChild(bBadge);
                }
                const newHtml = `
                    🏠 <strong>Teljes ház eredő hőveszteségi tényezője: ${cal.h_total_wk} W/K</strong>
                    <span style="color:var(--muted); margin-left:8px;">
                        (Fal/Födém/Padló/Lábazat: ${cal.h_envelope_wk} W/K • Nyílászárók: ${cal.h_windows_wk} W/K • Szellőzés: ${cal.h_ventilation_wk} W/K)
                    </span>
                `;
                if (bBadge.innerHTML !== newHtml) {
                    bBadge.innerHTML = newHtml;
                }
            }

            const subtitleEls = Array.from(buildingRoot.querySelectorAll("div, p, span")).filter(el =>
                !el.querySelector("div, p") &&
                el.textContent.includes("Alapterület:") &&
                el.textContent.includes("m²")
            );

            subtitleEls.forEach(subtitleEl => {
                const roomBox = findRoomContainer(subtitleEl);
                if (!roomBox) return;

                const headingCandidates = Array.from(roomBox.querySelectorAll("h1, h2, h3, h4, strong, span, div")).filter(
                    el => !el.querySelector("div, p, button, input, select")
                );
                let rData = null;
                for (const cand of headingCandidates) {
                    const key = cand.textContent.trim().toLowerCase();
                    if (roomsByName[key]) {
                        rData = roomsByName[key];
                        break;
                    }
                }
                if (!rData) return;

                let wkSpan = subtitleEl.querySelector(".room-wk-annot");
                if (!wkSpan) {
                    wkSpan = document.createElement("span");
                    wkSpan.className = "room-wk-annot";
                    wkSpan.style.cssText = "color: var(--accent, #38bdf8); font-weight: 600;";
                    subtitleEl.appendChild(wkSpan);
                }
                const nextTxt = ` | Hőveszteség: ${rData.h_total_wk} W/K (nyílászárók: ${rData.h_windows_wk} W/K)`;
                if (wkSpan.textContent !== nextTxt) {
                    wkSpan.textContent = nextTxt;
                }

                const roomOpenings = openingsList.filter(o => Number(o.room_id) === Number(rData.room_id));
                if (roomOpenings.length === 0) return;

                const itemLabels = Array.from(roomBox.querySelectorAll("span, div")).filter(el =>
                    !el.querySelector("div, p, button, input, select") &&
                    !el.classList.contains("win-wk-tag") &&
                    el.textContent.includes("—") &&
                    el.textContent.includes("m²")
                );

                roomOpenings.forEach(op => {
                    const winName = String(op.name || "").trim();
                    if (!winName) return;

                    const targetEl = itemLabels.find(el =>
                        el.textContent.includes(winName) &&
                        !el.querySelector(".win-wk-tag")
                    );
                    if (targetEl) {
                        const tag = document.createElement("span");
                        tag.className = "win-wk-tag";
                        tag.style.cssText = "color: var(--accent, #38bdf8); font-weight: 600; margin-left: 6px;";
                        tag.textContent = `• U≈${op.u_w_wm2k} W/m²K (${op.h_wk} W/K)`;
                        targetEl.appendChild(tag);
                    }
                });
            });
        } finally {
            isAnnotating = false;
            const buildingNode = document.getElementById("cat-building");
            if (buildingObserver && buildingNode) {
                buildingObserver.observe(buildingNode, { childList: true, subtree: true });
            }
        }
    }

    function startBuildingObserver() {
        if (buildingObserver) return;
        const buildingNode = document.getElementById("cat-building");
        if (!buildingNode) return;

        buildingObserver = new MutationObserver(() => {
            annotateBuildingAndRooms();
            if (Date.now() - lastFetchTs > 1500) {
                clearTimeout(refreshTimer);
                refreshTimer = setTimeout(() => {
                    load(true);
                }, 500);
            }
        });
        buildingObserver.observe(buildingNode, { childList: true, subtree: true });
    }

    async function load(silent = false) {
        if (!silent) {
            injectCard();
        }

        lastFetchTs = Date.now();
        const res = await fetch("/api/settings/hvac-math-params");
        if (!res.ok) return;
        const data = await res.json();
        cachedState = data;

        if (document.getElementById("hvac-math-params-card")) {
            applyStateToForm(
                data.thresholds || {},
                data.calibrated || {},
                data.climate_entities || [],
                data.resolved_thresholds || {}
            );
        }
        annotateBuildingAndRooms();
    }

    async function recalibrate() {
        const statusBox = document.getElementById("hp-active-math-status");
        if (statusBox) {
            statusBox.textContent = "⏳ Újrakalkulálás folyamatban (épületburok, nyílászárók, hőleadók, osztó-gyűjtő, termosztátok)...";
        }

        const res = await fetch("/api/settings/hvac-math-params/recalibrate", { method: "POST" });
        if (!res.ok) {
            if (statusBox) statusBox.textContent = "❌ Hiba a parametrizáló motor futtatásakor.";
            return;
        }
        await load();

        if (typeof showToast === "function") {
            showToast("✅ Rendszer-parametrizálás frissítve!");
        }
    }

    async function save() {
        const numVal = (id, def) => {
            const raw = document.getElementById(id)?.value;
            const parsed = parseFloat(String(raw ?? "").replace(",", "."));
            return Number.isFinite(parsed) ? parsed : def;
        };

        const strVal = (id, def = "") => {
            const v = document.getElementById(id)?.value;
            return v !== undefined && v !== null ? String(v).trim() : def;
        };

        const payload = {
            buffer_pump_start_temp: numVal("hp-buffer-pump-start", 34.0),
            min_usable_return_temp: numVal("hp-min-usable-return", 29.0),
            buffer_max_temp: numVal("hp-buffer-max-temp", 80.0),
            min_useful_dt_k: numVal("hp-min-dt", 3.0),
            primary_flow_lpm: numVal("hp-primary-flow", 12.0),
            boiler_nominal_kw: numVal("hp-boiler-kw", 12.0),
            heating_circuit_flow_lpm: numVal("hp-circuit-flow", 6.0),
            active_circuits_count: Math.max(1, Math.round(numVal("hp-circuits-count", 1))),
            pump_threshold_mode: strVal("hp-pump-mode", "static"),
            pump_threshold_entity_id: strVal("hp-pump-entity", ""),
            return_threshold_mode: strVal("hp-return-mode", "static"),
            return_threshold_entity_id: strVal("hp-return-entity", ""),
            boiler_threshold_mode: strVal("hp-boiler-mode", "static"),
            boiler_threshold_entity_id: strVal("hp-boiler-entity", "")
        };

        const res = await fetch("/api/settings/hvac-math-params", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        if (res.ok) {
            await load();
            if (typeof showToast === "function") {
                showToast("✅ Üzemi küszöbök és termosztát-kapcsolatok elmentve!");
            }
        }
    }

    function init() {
        if (!initialized) {
            initialized = true;
            startBuildingObserver();
        }
        injectCard();
        load();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

    return { init, load, save, recalibrate, annotateBuildingAndRooms, syncHybridControls };
})();