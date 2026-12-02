window.HaEntitiesModule = (() => {
    const ROLE_OPTIONS = [
        { value: "ignore", label: "— Figyelmen kívül hagyva —" },

        // Hőmérsékletek
        { value: "outdoor_temp", label: "🌡️ Külső hőmérséklet (°C)" },
        { value: "room_temp", label: "🏠 Helyiség hőmérséklet (°C)" },
        { value: "buffer_temp", label: "🛢️ Puffertartály hőmérséklet (°C)" },
        { value: "supply_temp", label: "🔥 Előremenő vízhőmérséklet (°C)" },
        { value: "return_temp", label: "❄️ Visszatérő vízhőmérséklet (°C)" },

        // Vezérlés és gépészet
        { value: "thermostat", label: "🎛️ Termosztát (szoba / fancoil / zóna)" },
        { value: "ac_unit", label: "❄️ Klíma / Split egység" },
        { value: "pump_state", label: "💧 Szivattyú állapot / fokozat" },
        { value: "valve_state", label: "🔀 Szelep / Keverőszelep állapot" },
        { value: "boiler_state", label: "🪵 Kazán / Hőtermelő állapot" },

        // Pillanatnyi teljesítmények (előjeles W / kW)
        { value: "pv_power", label: "☀️ Napelem pillanatnyi teljesítmény (W / kW)" },
        { value: "grid_power", label: "⚡ Hálózati teljesítmény (+/- W / kW)" },
        { value: "battery_power", label: "🔋 Akkumulátor teljesítmény (+/- töltés/kisütés W / kW)" },
        { value: "house_load_power", label: "🔌 Ház összfogyasztás (W / kW)" },
        { value: "hvac_power", label: "♨️ Fűtés/Hűtés/Gépészet fogyasztás (W / kW)" },

        // Akkumulátor és energia-mérleg (kWh / Wh / %)
        { value: "battery_soc", label: "🔋 Akkumulátor töltöttség (%)" },
        { value: "pv_energy", label: "📈 Napelem energia (kWh / Wh)" },
        { value: "grid_energy", label: "⚡ Hálózati energia (kWh / Wh)" },
        { value: "battery_energy", label: "🔋 Akkumulátor energia (kWh / Wh)" },

        // Időjárás és előrejelzés
        { value: "weather_forecast", label: "🌤️ Időjárás / Előrejelzés (weather.*)" },
        { value: "pv_forecast", label: "🔮 PV / Solcast előrejelzés (kWh / Wh)" }
    ];

    let allEntities = [];
    let dirtyMap = {}; // entity_id -> módosított objektum
    let initialized = false;

    async function init() {
        if (!initialized) {
            await loadConfig();
            initialized = true;
        }
        await loadEntities();
    }

    async function loadConfig() {
        const res = await fetch("/api/ha/config");
        const cfg = await res.json();
        document.getElementById("ha-url").value = cfg.ha_url || "";
        // A szerver biztonsági okból nem adja vissza a tokent, csak azt, hogy van-e mentve.
        const tokenEl = document.getElementById("ha-token");
        tokenEl.value = "";
        tokenEl.placeholder = cfg.has_token
            ? "Token elmentve (rejtett) – csak cseréhez írj be újat"
            : "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...";
    }

    async function testConnection() {
        const ha_url = document.getElementById("ha-url").value.trim();
        const ha_token = document.getElementById("ha-token").value.trim();
        const statusEl = document.getElementById("ha-conn-status");
        statusEl.textContent = "Kapcsolódás folyamatban...";
        statusEl.style.color = "var(--muted)";

        const res = await fetch("/api/ha/test-connection", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ha_url, ha_token })
        });
        const data = await res.json();
        if (res.ok) {
            statusEl.textContent = `✅ Sikeres kapcsolat! (${data.entity_count} entitás elérhető)`;
            statusEl.style.color = "var(--success)";
        } else {
            statusEl.textContent = `❌ ${data.detail || "Kapcsolódási hiba"}`;
            statusEl.style.color = "var(--danger)";
        }
    }

    async function saveConfig() {
        const ha_url = document.getElementById("ha-url").value.trim();
        const ha_token = document.getElementById("ha-token").value.trim();
        const res = await fetch("/api/ha/config", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ha_url, ha_token })
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            showToast(`❌ ${data.detail || "Mentési hiba"}`);
            return;
        }
        showToast("Home Assistant kapcsolat elmentve!");
        await loadConfig();
        await loadEntities();
    }

    async function loadEntities() {
        const tbody = document.getElementById("ha-entities-tbody");
        tbody.innerHTML = '<tr><td colspan="4" style="color:var(--muted);">Entitások lekérése...</td></tr>';

        const res = await fetch("/api/ha/entities");
        const data = await res.json();
        allEntities = data.entities || [];
        dirtyMap = {};
        updateMonitoredBadge();
        renderTable();

        if (window.EntityGroupingModule && typeof window.EntityGroupingModule.loadMetadata === "function") {
            await window.EntityGroupingModule.loadMetadata();
        }
    }

    function updateMonitoredBadge() {
        const activeCount = allEntities.filter(e => e.role && e.role !== "ignore").length;
        document.getElementById("ha-monitored-count").textContent = `${activeCount} kijelölt szenzor`;
    }

    function onRoleChange(idx, newRole) {
        const item = allEntities[idx];
        item.role = newRole;
        dirtyMap[item.entity_id] = item;
        updateMonitoredBadge();
    }

    function onGroupChange(idx, newGroup) {
        const item = allEntities[idx];
        item.group_name = newGroup;
        dirtyMap[item.entity_id] = item;
    }

    function renderTable() {
        const tbody = document.getElementById("ha-entities-tbody");
        const q = (document.getElementById("ha-search").value || "").toLowerCase().trim();
        const domFilter = document.getElementById("ha-domain-filter").value;
        const assignedFilter = document.getElementById("ha-assigned-filter").value;

        const filtered = allEntities
            .map((e, idx) => ({ ...e, _idx: idx }))
            .filter(e => {
                if (domFilter !== "ALL" && e.domain !== domFilter) return false;
                if (assignedFilter === "ASSIGNED" && e.role === "ignore") return false;
                if (assignedFilter === "UNASSIGNED" && e.role !== "ignore") return false;
                if (q && !e.entity_id.toLowerCase().includes(q) && !e.friendly_name.toLowerCase().includes(q)) return false;
                return true;
            });

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" style="color:var(--muted);">Nincs a szűrésnek megfelelő entitás.</td></tr>';
            return;
        }

        tbody.innerHTML = filtered.slice(0, 300).map(e => {
            const isAssigned = e.role !== "ignore";
            const rowStyle = isAssigned ? "background: rgba(14, 165, 233, 0.08);" : "";
            const optionsHtml = ROLE_OPTIONS.map(opt =>
                `<option value="${opt.value}" ${e.role === opt.value ? "selected" : ""}>${opt.label}</option>`
            ).join("");

            return `
                <tr style="${rowStyle}">
                    <td>
                        <div style="font-weight:600;">${escapeHtml(e.friendly_name)}</div>
                        <div style="font-size:0.78rem; color:var(--muted);"><code>${escapeHtml(e.entity_id)}</code></div>
                    </td>
                    <td>
                        <span class="badge ${isAssigned ? "badge-central" : ""}">${escapeHtml(String(e.state))} ${escapeHtml(e.unit)}</span>
                        ${e.details ? `<div style="font-size:0.76rem; color:var(--muted); margin-top:4px;">${escapeHtml(e.details)}</div>` : ""}
                    </td>
                    <td>
                        <select style="width:100%;" onchange="HaEntitiesModule.onRoleChange(${e._idx}, this.value)">
                            ${optionsHtml}
                        </select>
                    </td>
                    <td>
                        <input type="text" style="width:100%;" value="${escapeHtml(e.group_name || "")}"
                               placeholder="pl. Hálószoba / Puffer"
                               oninput="HaEntitiesModule.onGroupChange(${e._idx}, this.value)">
                    </td>
                </tr>
            `;
        }).join("");
    }

    async function saveAllChanges() {
        const items = Object.values(dirtyMap);
        const hasGroupingSaver =
            window.EntityGroupingModule &&
            typeof window.EntityGroupingModule.saveAllGrouping === "function";

        if (items.length === 0 && !hasGroupingSaver) {
            showToast("Nincs mentésre váró változtatás.");
            return;
        }

        if (items.length > 0) {
            const res = await fetch("/api/ha/entities", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ items })
            });
            if (res.ok) {
                dirtyMap = {};
                if (!hasGroupingSaver) {
                    showToast(`${items.length} entitás szerepköre elmentve!`);
                    renderTable();
                }
            }
        }

        if (hasGroupingSaver) {
            await window.EntityGroupingModule.saveAllGrouping();
        }
    }

    return {
        init,
        testConnection,
        saveConfig,
        loadEntities,
        renderTable,
        onRoleChange,
        onGroupChange,
        saveAllChanges
    };
})();
