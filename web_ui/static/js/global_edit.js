window.GlobalEditModule = (() => {
    const FIELD_LABELS = {
        name: "Megnevezés",
        room_id: "Helyiség",
        window_type_id: "Nyílászáró típus",
        opening_type_id: "Nyílászáró típus",
        emitter_id: "Hőleadó típus",
        emitter_type_id: "Hőleadó típus",
        generator_id: "Hőtermelő típus",
        generator_type_id: "Hőtermelő típus",
        u_value: "Hőátbocsátási tényező U (W/m²K)",
        g_value: "Napsugárzás átbocsátás (g-érték)",
        width: "Szélesség (m)",
        width_m: "Szélesség (m)",
        height: "Magasság (m)",
        height_m: "Magasság (m)",
        area: "Alapterület (m²)",
        area_m2: "Alapterület (m²)",
        ceiling_height: "Belmagasság (m)",
        ceiling_height_m: "Belmagasság (m)",
        volume_m3: "Légtérfogat (m³)",
        volume_l: "Térfogat (liter)",
        emitter_type: "Hőleadó jellege",
        generator_type: "Hőtermelő jellege",
        component_type: "Komponens típusa",
        power_w: "Névleges teljesítmény (W)",
        power_kw: "Névleges teljesítmény (kW)",
        rated_power_kw: "Névleges teljesítmény (kW)",
        nominal_power_w: "Névleges teljesítmény (W)",
        supply_temp: "Tervezett előremenő (°C)",
        supply_temp_c: "Tervezett előremenő (°C)",
        return_temp: "Tervezett visszatérő (°C)",
        return_temp_c: "Tervezett visszatérő (°C)",
        delta_t: "Tervezett ΔT (K)",
        efficiency: "Hatásfok (0.0 – 1.0 vagy %)",
        cop: "COP / SCOP érték",
        flow_rate_lpm: "Térfogatáram (L/perc)",
        quantity: "Darabszám (db)",
        count: "Darabszám (db)",
        orientation: "Tájolás (É / K / D / Ny)",
        target_temp: "Célhőmérséklet (°C)",
        target_temp_c: "Célhőmérséklet (°C)",
        is_heated: "Fűtött helyiség (1 = igen, 0 = nem)",
        note: "Megjegyzés"
    };

    const DELETE_FN_TO_TABLE = [
        { regex: /deleteWindowType\(\s*(\d+)\s*\)/, table: "window_types" },
        { regex: /deleteHeatEmitter\(\s*(\d+)\s*\)/, table: "heat_emitters" },
        { regex: /deleteEmitter\(\s*(\d+)\s*\)/, table: "heat_emitters" },
        { regex: /deleteHeatGenerator\(\s*(\d+)\s*\)/, table: "heat_generators" },
        { regex: /deleteGenerator\(\s*(\d+)\s*\)/, table: "heat_generators" },
        { regex: /deleteHvacComponent\(\s*(\d+)\s*\)/, table: "hvac_components" },
        { regex: /deleteHvac\(\s*(\d+)\s*\)/, table: "hvac_components" },
        { regex: /deleteRoomOpening\(\s*(\d+)\s*\)/, table: "room_openings" },
        { regex: /deleteRoomEmitter\(\s*(\d+)\s*\)/, table: "room_emitters" },
        { regex: /deleteRoomGenerator\(\s*(\d+)\s*\)/, table: "room_generators" },
        { regex: /deleteRoom\(\s*(\d+)\s*\)/, table: "rooms" }
    ];

    let currentEdit = null;
    let observer = null;

    function esc(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function ensureModal() {
        if (document.getElementById("global-edit-modal")) return;

        const modal = document.createElement("div");
        modal.id = "global-edit-modal";
        modal.style.cssText = [
            "display:none",
            "position:fixed",
            "inset:0",
            "background:rgba(2, 6, 23, 0.78)",
            "z-index:9999",
            "align-items:center",
            "justify-content:center",
            "padding:16px"
        ].join(";");

        modal.innerHTML = `
            <div style="background:var(--card, #1e293b); border:1px solid var(--border, #334155); border-radius:12px; width:100%; max-width:520px; max-height:90vh; overflow-y:auto; padding:20px; box-shadow:0 20px 45px rgba(0,0,0,0.55);">
                <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--border, #334155); padding-bottom:10px; margin-bottom:16px;">
                    <h3 id="global-edit-title" style="margin:0; font-size:1.08rem;">✏️ Elem szerkesztése</h3>
                    <button type="button" class="btn btn-secondary" style="padding:4px 10px;" onclick="GlobalEditModule.closeModal()">✕</button>
                </div>
                <form id="global-edit-form" onsubmit="GlobalEditModule.submitEdit(event)">
                    <div id="global-edit-fields" style="display:flex; flex-direction:column; gap:12px;"></div>
                    <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:18px; border-top:1px solid var(--border, #334155); padding-top:12px;">
                        <button type="button" class="btn btn-secondary" onclick="GlobalEditModule.closeModal()">Mégse</button>
                        <button type="submit" class="btn">💾 Módosítások mentése</button>
                    </div>
                </form>
            </div>
        `;

        modal.addEventListener("click", (e) => {
            if (e.target === modal) closeModal();
        });

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && modal.style.display === "flex") {
                closeModal();
            }
        });

        document.body.appendChild(modal);
    }

    function resolveTarget(btn) {
        if (btn.dataset.editTable && btn.dataset.editId) {
            return { table: btn.dataset.editTable, id: Number(btn.dataset.editId) };
        }
        const onclickAttr = btn.getAttribute("onclick") || "";
        for (const rule of DELETE_FN_TO_TABLE) {
            const m = onclickAttr.match(rule.regex);
            if (m) {
                return { table: rule.table, id: Number(m[1]) };
            }
        }
        return null;
    }

    function injectEditButtons() {
        const settingsRoot = document.getElementById("view-settings");
        if (!settingsRoot) return;

        const buttons = settingsRoot.querySelectorAll("button[onclick]");
        buttons.forEach((btn) => {
            if (btn.classList.contains("global-edit-btn")) return;
            if (btn.dataset.hasEditBtn === "1") return;

            const target = resolveTarget(btn);
            if (!target) return;

            btn.dataset.hasEditBtn = "1";

            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "btn btn-secondary global-edit-btn";
            editBtn.title = "Szerkesztés";
            editBtn.textContent = "✏️";
            editBtn.style.cssText = "padding: 3px 8px; font-size: 0.78rem; margin-right: 4px;";
            editBtn.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                openEdit(target.table, target.id);
            });

            btn.parentNode.insertBefore(editBtn, btn);
        });
    }

    async function openEdit(table, id) {
        ensureModal();
        const modal = document.getElementById("global-edit-modal");
        const titleEl = document.getElementById("global-edit-title");
        const fieldsEl = document.getElementById("global-edit-fields");

        titleEl.textContent = "⏳ Adatok betöltése...";
        fieldsEl.innerHTML = "";
        modal.style.display = "flex";

        const res = await fetch(`/api/settings/item/${encodeURIComponent(table)}/${id}`);
        const data = await res.json();

        if (!res.ok) {
            closeModal();
            if (typeof showToast === "function") showToast(data.detail || "Hiba a betöltéskor.");
            return;
        }

        currentEdit = data;
        titleEl.textContent = `✏️ ${data.title} (#${id})`;

        fieldsEl.innerHTML = data.columns.map((col) => {
            const label = FIELD_LABELS[col.name] || col.name;
            const currentVal = data.item[col.name] ?? "";
            const lookupList = data.lookups[col.name];

            if (Array.isArray(lookupList) && lookupList.length > 0) {
                const options = lookupList.map((opt) =>
                    `<option value="${esc(opt.id)}" ${String(opt.id) === String(currentVal) ? "selected" : ""}>${esc(opt.label)}</option>`
                ).join("");
                return `
                    <div class="field">
                        <label>${esc(label)}</label>
                        <select name="${esc(col.name)}" style="width:100%;">${options}</select>
                    </div>
                `;
            }

            const isNumeric = col.type.includes("INT") || col.type.includes("REAL") || col.type.includes("FLOAT") || col.type.includes("NUM");
            const inputType = isNumeric ? "number" : "text";
            const stepAttr = (col.type.includes("REAL") || col.type.includes("FLOAT") || col.type.includes("NUM")) ? 'step="any"' : "";

            return `
                <div class="field">
                    <label>${esc(label)}</label>
                    <input type="${inputType}" ${stepAttr} name="${esc(col.name)}" value="${esc(currentVal)}" style="width:100%;">
                </div>
            `;
        }).join("");
    }

    function closeModal() {
        const modal = document.getElementById("global-edit-modal");
        if (modal) modal.style.display = "none";
        currentEdit = null;
    }

    async function submitEdit(event) {
        event.preventDefault();
        if (!currentEdit) return;

        const form = document.getElementById("global-edit-form");
        const fields = {};
        for (const col of currentEdit.columns) {
            const el = form.elements[col.name];
            if (el) fields[col.name] = el.value;
        }

        const res = await fetch(`/api/settings/item/${encodeURIComponent(currentEdit.table)}/${currentEdit.item.id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields })
        });
        const data = await res.json();

        if (!res.ok) {
            if (typeof showToast === "function") showToast(`❌ ${data.detail || "Mentési hiba"}`);
            return;
        }

        closeModal();
        if (typeof showToast === "function") showToast("✅ Módosítás elmentve!");
        await refreshSettingsViews();
    }

    async function refreshSettingsViews() {
        const reloaders = [
            "loadAllSettings",
            "loadBuilding",
            "loadWindowTypes",
            "loadHeatEmitters",
            "loadHeatGenerators",
            "loadHvacComponents",
            "loadSolar",
            "loadRooms"
        ];
        for (const fnName of reloaders) {
            if (typeof window[fnName] === "function") {
                await window[fnName]();
                if (fnName === "loadAllSettings") break;
            }
        }
        injectEditButtons();
    }

    function init() {
        injectEditButtons();
        const settingsRoot = document.getElementById("view-settings");
        if (settingsRoot && !observer) {
            observer = new MutationObserver(() => injectEditButtons());
            observer.observe(settingsRoot, { childList: true, subtree: true });
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

    return { init, openEdit, closeModal, submitEdit, injectEditButtons };
})();