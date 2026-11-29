window.DashboardOverviewTab = (() => {
    function esc(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function fmtPower(watts) {
        if (watts === null || watts === undefined) return "—";
        if (Math.abs(watts) >= 1000) {
            return `${(watts / 1000).toFixed(2)} kW`;
        }
        return `${Math.round(watts)} W`;
    }

    function fmtHours(hours) {
        if (hours === null || hours === undefined) return "—";
        const h = Math.floor(hours);
        const m = Math.round((hours - h) * 60);
        return `${h} óra ${m} perc`;
    }

    function translateState(st) {
        const s = String(st || "").toLowerCase();
        if (s === "heating" || s === "heat" || s === "on") return "Fűt";
        if (s === "idle" || s === "standby") return "Készenlét";
        if (s === "cooling" || s === "cool") return "Hűt";
        if (s === "off") return "Ki";
        if (s === "unlinked") return "Nincs HA entitás";
        return st || "—";
    }

    async function refresh() {
        const res = await fetch("/api/dashboard/overview");
        if (!res.ok) return;
        const d = await res.json();

        window.DashboardShell.setStatusText(
            d.ha_online
                ? `🟢 HA Élő (${d.monitored_count} szenzor) • ${d.timestamp}`
                : `🟠 HA Offline / Nincs élő adat • ${d.timestamp}`,
            d.ha_online
        );

        const t = d.thermal || {};
        const outStr = t.outdoor_temp !== null ? `${t.outdoor_temp} °C` : "—";
        const inStr = t.indoor_temp !== null ? `${t.indoor_temp} °C` : "—";
        document.getElementById("ov-temp-main").textContent = `${outStr} / ${inStr}`;
        document.getElementById("ov-temp-sub").textContent =
            `ΔT épület: ${t.delta_t_building !== null ? t.delta_t_building + " K" : "—"} • Fűtött terület: ${t.heated_area_m2} m²`;

        const lossMainText = t.heat_loss_w !== null
            ? `${fmtPower(t.heat_loss_w)} <span style="font-size:0.95rem; font-weight:500; color:var(--accent, #38bdf8);">(${t.h_total_wk} W/K)</span>`
            : `${t.h_total_wk ?? "—"} W/K`;
        document.getElementById("ov-loss-main").innerHTML = lossMainText;
        document.getElementById("ov-loss-sub").textContent =
            `Teljes ház: ${t.h_total_wk ?? "—"} W/K (Burok: ${t.h_envelope_wk ?? 0} • Ablak: ${t.h_windows_wk ?? 0} • Szell.: ${t.h_ventilation_wk ?? 0})`;

        const b = d.buffer || {};
        document.getElementById("ov-buf-main").textContent =
            b.stored_kwh !== null ? `${b.stored_kwh} kWh (${b.charge_pct ?? 0}%)` : "— kWh";
        document.getElementById("ov-buf-sub").textContent =
            `Puffer: ${b.buffer_temp !== null ? b.buffer_temp + " °C" : "—"} (${b.volume_l} L) • Áthidalás: ${fmtHours(b.bridge_hours)}`;

        const el = d.electrical || {};
        document.getElementById("ov-elec-main").textContent = `PV: ${fmtPower(el.pv_power_w)}`;
        document.getElementById("ov-elec-sub").textContent =
            `Ház: ${fmtPower(el.house_load_w)} • Akksi: ${el.battery_soc !== null ? el.battery_soc + "%" : "—"} (${fmtPower(el.battery_power_w)})`;

        document.getElementById("ov-hyd-buffer").textContent = b.buffer_temp !== null ? `${b.buffer_temp} °C` : "— °C";
        document.getElementById("ov-hyd-supply").textContent = b.supply_temp !== null ? `${b.supply_temp} °C` : "— °C";
        document.getElementById("ov-hyd-return").textContent = b.return_temp !== null ? `${b.return_temp} °C` : "— °C";
        document.getElementById("ov-hyd-dt").textContent = b.delta_t_water !== null ? `${b.delta_t_water} K` : "— K";

        const actEl = document.getElementById("ov-actuators-list");
        if (d.actuators && d.actuators.length > 0) {
            actEl.innerHTML = d.actuators.map(a => `
                <span class="badge badge-central" style="padding:6px 10px; font-size:0.84rem;">
                    ${esc(a.icon)} ${esc(a.name)}: <strong>${esc(translateState(a.state))}</strong>
                </span>
            `).join("");
        } else {
            actEl.innerHTML = '<span style="font-size:0.84rem; color:var(--muted);">Nincs beállított kazán/szivattyú állapot-szenzor a HA Entitásoknál.</span>';
        }

        const resEl = document.getElementById("ov-reserve-grid");
        const totalThermalAndBat = ((b.stored_kwh || 0) + (el.battery_stored_kwh || 0)).toFixed(2);
        const w = d.weather;
        resEl.innerHTML = `
            <div style="background:rgba(15,23,42,0.45); border:1px solid var(--border); border-radius:8px; padding:12px;">
                <div style="font-size:0.8rem; color:var(--muted);">🔋 Akkumulátor tárolt energia</div>
                <div style="font-size:1.25rem; font-weight:700; margin-top:4px;">${el.battery_stored_kwh !== null ? el.battery_stored_kwh + " kWh" : "—"}</div>
                <div style="font-size:0.78rem; color:var(--muted); margin-top:2px;">Hálózat: ${fmtPower(el.grid_power_w)}</div>
            </div>
            <div style="background:rgba(15,23,42,0.45); border:1px solid var(--border); border-radius:8px; padding:12px;">
                <div style="font-size:0.8rem; color:var(--muted);">⚡ Összes tárolt tartalék (Puffer + Akksi)</div>
                <div style="font-size:1.25rem; font-weight:700; margin-top:4px;">${totalThermalAndBat} kWh</div>
                <div style="font-size:0.78rem; color:var(--muted); margin-top:2px;">Fűtés/Klíma villamos: ${fmtPower(el.hvac_power_w)}</div>
            </div>
            <div style="background:rgba(15,23,42,0.45); border:1px solid var(--border); border-radius:8px; padding:12px;">
                <div style="font-size:0.8rem; color:var(--muted);">🔮 PV Előrejelzés (Solcast)</div>
                <div style="font-size:1.25rem; font-weight:700; margin-top:4px;">${el.pv_forecast_kwh !== null ? el.pv_forecast_kwh + " kWh" : "—"}</div>
                <div style="font-size:0.78rem; color:var(--muted); margin-top:2px;">${w ? `Időjárás: ${esc(w.state)} (${w.temperature ?? "—"} °C)` : "Nincs időjárás-entitás"}</div>
            </div>
        `;

        const roomsEl = document.getElementById("ov-rooms-grid");
        if (!d.rooms || d.rooms.length === 0) {
            roomsEl.innerHTML = '<div style="color:var(--muted); font-size:0.86rem;">Még nincs felvett helyiség a Settings fülön.</div>';
            return;
        }

        roomsEl.innerHTML = d.rooms.map(r => {
            const emitters = r.emitters || [];
            const generators = r.generators || [];
            const totalDevices = emitters.length + generators.length;

            // Fejléc jelvények (ha a klíma vagy a fancoil fűt)
            const headerBadges = [];
            if (r.ac_heating_active) {
                headerBadges.push(`<span class="badge badge-central">❄️ Klíma fűt</span>`);
            }
            const fcHeating = emitters.some(em => em.mode === "active_fan" || em.status === "heating" || em.status === "on");
            if (fcHeating) {
                headerBadges.push(`<span class="badge badge-central">🌡️ Fancoil fűt</span>`);
            }
            if (headerBadges.length === 0 && r.hvac_action) {
                headerBadges.push(`<span class="badge">${esc(translateState(r.hvac_action))}</span>`);
            }

            const wkStr = r.h_total_wk > 0 ? `${r.h_total_wk} W/K` : "—";
            const wStr = r.heat_loss_w !== null ? ` • Veszteség: <strong>${r.heat_loss_w} W</strong>` : "";

            // Külön sor minden egyes hőleadónak (Fancoil/Radiátor) ÉS helyi hőtermelőnek (Klíma)
            const deviceRows = [];

            emitters.forEach(em => {
                const isActive = em.mode === "active_fan" || em.status === "heating" || em.status === "on";
                const isPassive = em.mode === "passive_convection" && em.current_kw > 0;
                let stateLabel = translateState(em.status);
                if (em.mode === "active_fan") stateLabel = `Aktív (${em.current_kw} kW)`;
                else if (isPassive) stateLabel = `Nyugalmi (${em.current_kw} kW)`;

                const targetTxt = em.target_temp !== null && em.target_temp !== undefined
                    ? `cél: ${em.target_temp} °C • `
                    : "";
                const badgeCls = isActive ? "badge badge-central" : "badge";

                deviceRows.push(`
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; padding:4px 0;">
                        <span style="font-size:0.78rem; color:var(--text);">🌡️ ${esc(em.name)}</span>
                        <span class="${badgeCls}" style="font-size:0.72rem; padding:2px 7px;">${targetTxt}${esc(stateLabel)}</span>
                    </div>
                `);
            });

            generators.forEach(gen => {
                const targetTxt = gen.target_temp !== null && gen.target_temp !== undefined
                    ? `cél: ${gen.target_temp} °C • `
                    : "";
                const stateLabel = translateState(gen.state);
                const badgeCls = gen.is_heating ? "badge badge-central" : "badge";

                deviceRows.push(`
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; padding:4px 0;">
                        <span style="font-size:0.78rem; color:var(--text);">❄️ ${esc(gen.name)}</span>
                        <span class="${badgeCls}" style="font-size:0.72rem; padding:2px 7px;">${targetTxt}${esc(stateLabel)}</span>
                    </div>
                `);
            });

            const singleTargetHtml = (totalDevices <= 1 && r.target_temp !== null)
                ? `<span style="font-size:0.82rem; font-weight:400; color:var(--muted);"> / cél: ${r.target_temp} °C</span>`
                : "";

            return `
                <div style="background:rgba(15,23,42,0.45); border:1px solid var(--border); border-radius:8px; padding:12px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:6px;">
                        <strong>${esc(r.name)}</strong>
                        <div style="display:flex; gap:4px; flex-wrap:wrap;">${headerBadges.join("")}</div>
                    </div>
                    <div style="font-size:1.3rem; font-weight:700;">
                        ${r.measured_temp !== null ? r.measured_temp + " °C" : "— °C"}
                        ${singleTargetHtml}
                    </div>
                    <div style="font-size:0.78rem; color:var(--muted); margin-top:4px;">
                        ${r.area_m2} m² • ${r.is_heated ? `${wkStr}${wStr}` : "Fűtetlen"}
                    </div>
                    ${deviceRows.length > 0 ? `<div style="margin-top:8px; border-top:1px dashed rgba(148,163,184,0.25); padding-top:6px;">${deviceRows.join("")}</div>` : ""}
                </div>
            `;
        }).join("");
    }

    return { refresh };
})();