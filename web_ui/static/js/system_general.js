window.SystemGeneralModule = (() => {
    const SKIN_STORAGE_KEY = "ea_ui_skin";
    const LIVE_STORAGE_KEY = "ea_live_refresh_enabled";

    const SKINS = [
        {
            key: "ha",
            name: "Home Assistant style",
            subtitle: "Lovelace Dark • Ciánkék (#03a9f4)",
            previewBg: "#111111",
            previewCard: "#1c1c1c",
            previewAccent: "#03a9f4",
            previewBorder: "rgba(255,255,255,0.14)",
            previewText: "#e1e1e1",
            previewRadius: "8px",
        },
        {
            key: "dark",
            name: "Dark",
            subtitle: "Éjfél Sötét • Kobaltkék (#3b82f6)",
            previewBg: "#090d16",
            previewCard: "#111827",
            previewAccent: "#3b82f6",
            previewBorder: "rgba(148,163,184,0.22)",
            previewText: "#e2e8f0",
            previewRadius: "7px",
        },
        {
            key: "light",
            name: "Light",
            subtitle: "Nappali Világos • Égkék (#0284c7)",
            previewBg: "#f1f5f9",
            previewCard: "#ffffff",
            previewAccent: "#0284c7",
            previewBorder: "rgba(15,23,42,0.14)",
            previewText: "#0f172a",
            previewRadius: "8px",
        },
        {
            key: "sharp",
            name: "Szögletes",
            subtitle: "Industrial Sharp • 0 px sarok • Borostyán",
            previewBg: "#121417",
            previewCard: "#191c21",
            previewAccent: "#f59e0b",
            previewBorder: "rgba(255,255,255,0.28)",
            previewText: "#e5e7eb",
            previewRadius: "0px",
        },
        {
            key: "hightech",
            name: "High-Tech",
            subtitle: "Sci-Fi HUD • Neon Cián • Telemetria rács",
            previewBg: "#030712",
            previewCard: "#081222",
            previewAccent: "#00d8ff",
            previewBorder: "rgba(0,240,255,0.48)",
            previewText: "#d8f3ff",
            previewRadius: "3px",
        },
    ];

    let initialized = false;
    let generalBtnEl = null;
    let generalPanelEl = null;
    let updateBtnEl = null;
    let updatePanelEl = null;
    let otherTabButtons = [];
    let otherTabPanels = [];
    let usesSubTabClass = false;

    let lastUpdateInfo = null;
    let updateStatusTimer = null;
    let reconnectTimer = null;

    function esc(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function getSavedSkin() {
        try {
            const val = localStorage.getItem(SKIN_STORAGE_KEY);
            if (val && SKINS.some((s) => s.key === val)) return val;
        } catch (_) {}
        return "ha";
    }

    function isLiveRefreshEnabled() {
        try {
            const val = localStorage.getItem(LIVE_STORAGE_KEY);
            if (val === "0" || val === "false") return false;
        } catch (_) {}
        return true;
    }

    function applySkin(skinKey, silent = false) {
        const chosen = SKINS.some((s) => s.key === skinKey) ? skinKey : "ha";
        document.documentElement.setAttribute("data-skin", chosen);
        try {
            localStorage.setItem(SKIN_STORAGE_KEY, chosen);
        } catch (_) {}

        renderSkinCards();

        if (!silent && typeof showToast === "function") {
            const spec = SKINS.find((s) => s.key === chosen);
            showToast(`🎨 Megjelenés váltva: ${spec ? spec.name : chosen}`);
        }
    }

    function hookDashboardPolling() {
        if (!window.DashboardShell || window.DashboardShell._liveHooked) return;
        window.DashboardShell._liveHooked = true;

        const origStartPolling = window.DashboardShell.startPolling;
        if (typeof origStartPolling === "function") {
            window.DashboardShell.startPolling = function (...args) {
                if (!isLiveRefreshEnabled()) {
                    if (typeof window.DashboardShell.stopPolling === "function") {
                        window.DashboardShell.stopPolling();
                    }
                    return;
                }
                return origStartPolling.apply(this, args);
            };
        }
    }

    function setLiveRefresh(enabled, silent = false) {
        const active = Boolean(enabled);
        try {
            localStorage.setItem(LIVE_STORAGE_KEY, active ? "1" : "0");
        } catch (_) {}

        hookDashboardPolling();

        if (window.DashboardShell) {
            if (active) {
                const dashView = document.getElementById("view-dashboard");
                if (dashView && dashView.style.display !== "none") {
                    if (typeof window.DashboardShell.startPolling === "function") {
                        window.DashboardShell.startPolling();
                    }
                    if (typeof window.DashboardShell.refreshCurrentTab === "function") {
                        window.DashboardShell.refreshCurrentTab();
                    }
                }
            } else if (typeof window.DashboardShell.stopPolling === "function") {
                window.DashboardShell.stopPolling();
            }
        }

        updateLiveUiState();

        if (!silent && typeof showToast === "function") {
            showToast(
                active
                    ? "🟢 Élő automatikus frissítés bekapcsolva (10 mp)"
                    : "⏸️ Élő automatikus frissítés kikapcsolva"
            );
        }
    }

    function updateLiveUiState() {
        const enabled = isLiveRefreshEnabled();
        const chk = document.getElementById("sys-gen-live-checkbox");
        const track = document.getElementById("sys-gen-live-track");
        const thumb = document.getElementById("sys-gen-live-thumb");
        const badge = document.getElementById("sys-gen-live-badge");

        if (chk) chk.checked = enabled;
        if (track) {
            track.style.background = enabled ? "var(--ha-primary, #03a9f4)" : "rgba(148,163,184,0.28)";
        }
        if (thumb) {
            thumb.style.transform = enabled ? "translateX(22px)" : "translateX(0px)";
        }
        if (badge) {
            badge.textContent = enabled
                ? "🟢 Aktív • Automatikus frissítés 10 másodpercenként"
                : "⏸️ Kikapcsolva • Csak kézi frissítés (fejléc gomb)";
            badge.className = enabled ? "badge badge-central" : "badge";
        }
    }

    function renderSkinCards() {
        const grid = document.getElementById("sys-gen-skins-grid");
        if (!grid) return;
        const current = getSavedSkin();

        grid.innerHTML = SKINS.map((s) => {
            const isSel = s.key === current;
            const borderStyle = isSel
                ? "2px solid var(--ha-primary, #03a9f4)"
                : "1px solid var(--ha-border, rgba(255,255,255,0.12))";
            const htGlow = s.key === "hightech" ? "box-shadow: 0 0 12px rgba(0,216,255,0.28);" : "";

            return `
                <div
                    role="button"
                    tabindex="0"
                    onclick="SystemGeneralModule.applySkin('${s.key}')"
                    onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();SystemGeneralModule.applySkin('${s.key}');}"
                    style="cursor:pointer; background:var(--ha-bg-subpanel); border:${borderStyle}; border-radius:var(--ha-radius-card); padding:12px; transition:transform 0.12s ease, border-color 0.15s ease; ${htGlow}"
                >
                    <div style="background:${s.previewBg}; border:1px solid ${s.previewBorder}; border-radius:${s.previewRadius}; padding:8px; margin-bottom:10px;">
                        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;">
                            <span style="display:inline-block; width:34px; height:6px; background:${s.previewAccent}; border-radius:${s.previewRadius};"></span>
                            <span style="display:inline-block; width:14px; height:6px; background:${s.previewText}; opacity:0.45; border-radius:${s.previewRadius};"></span>
                        </div>
                        <div style="background:${s.previewCard}; border:1px solid ${s.previewBorder}; border-radius:${s.previewRadius}; padding:7px;">
                            <div style="width:65%; height:6px; background:${s.previewText}; opacity:0.85; border-radius:${s.previewRadius}; margin-bottom:5px;"></div>
                            <div style="width:42%; height:5px; background:${s.previewAccent}; border-radius:${s.previewRadius};"></div>
                        </div>
                    </div>

                    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:3px;">
                        <strong style="font-size:0.92rem; color:var(--ha-text-strong);">${s.name}</strong>
                        ${isSel ? `<span class="badge badge-central" style="font-size:0.7rem; padding:2px 8px;">Aktív</span>` : ""}
                    </div>
                    <div style="font-size:0.76rem; color:var(--ha-text-muted);">${s.subtitle}</div>
                </div>
            `;
        }).join("");
    }

    function buildGeneralPanelHtml() {
        return `
            <div class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:10px;">
                    <div>
                        <h2 style="margin:0; border:none; padding:0;">🔄 Élő Adatfrissítés (Live Telemetry)</h2>
                        <p style="margin:4px 0 0 0; font-size:0.84rem; color:var(--ha-text-muted);">
                            A Dashboard fülek automatikus, 10 másodperces háttérfrissítésének vezérlése.
                        </p>
                    </div>
                    <label style="display:inline-flex; align-items:center; gap:12px; cursor:pointer; user-select:none;">
                        <input type="checkbox" id="sys-gen-live-checkbox" style="display:none;" onchange="SystemGeneralModule.setLiveRefresh(this.checked)">
                        <span id="sys-gen-live-track" style="position:relative; display:inline-block; width:48px; height:26px; border-radius:999px; background:var(--ha-primary); transition:background 0.2s ease;">
                            <span id="sys-gen-live-thumb" style="position:absolute; top:3px; left:3px; width:20px; height:20px; border-radius:50%; background:#ffffff; transition:transform 0.2s ease; box-shadow:0 1px 3px rgba(0,0,0,0.4);"></span>
                        </span>
                        <span style="font-weight:600; font-size:0.9rem;">Live frissítés</span>
                    </label>
                </div>
                <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; padding-top:8px; border-top:1px solid var(--ha-border);">
                    <span id="sys-gen-live-badge" class="badge badge-central" style="padding:5px 10px;"></span>
                    <span style="font-size:0.78rem; color:var(--ha-text-muted);">
                        Tipp: Kikapcsolt állapotban a felső sávban található <strong>Frissítés</strong> gombbal bármikor lekérhető az aktuális állapot.
                    </span>
                </div>
            </div>

            <div class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
                    <div>
                        <h2 style="margin:0; border:none; padding:0;">🎨 Felület Megjelenése (Skin választás)</h2>
                        <p style="margin:4px 0 0 0; font-size:0.84rem; color:var(--ha-text-muted);">
                            Válaszd ki az Energetics monitor vizuális stílusát — a módosítás azonnal életbe lép és mentésre kerül.
                        </p>
                    </div>
                </div>
                <div id="sys-gen-skins-grid" style="display:grid; grid-template-columns: repeat(auto-fit, minmax(215px, 1fr)); gap:14px;"></div>
            </div>
        `;
    }

    function buildUpdatePanelHtml() {
        return `
            <div class="card">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; border-bottom:1px solid var(--border); padding-bottom:10px; margin-bottom:14px;">
                    <div>
                        <h2 style="margin:0; border:none; padding:0;">🔄 Rendszerfrissítés (GitHub Releases)</h2>
                        <div style="font-size:0.82rem; color:var(--muted); margin-top:4px;">
                            Repó: <a href="https://github.com/karolyia79/energetics-monitor/releases" target="_blank" rel="noopener noreferrer" style="color:var(--accent); text-decoration:none;">karolyia79/energetics-monitor</a> • Automatikus ellenőrzés: 15 percenként
                        </div>
                    </div>
                    <div id="sys-upd-status-pill" class="badge" style="padding:5px 11px; font-size:0.82rem;">⏳ Ellenőrzés...</div>
                </div>

                <div class="grid-3-eq" style="margin-bottom:16px;">
                    <div style="background:var(--ha-bg-subpanel, #151b23); border:1px solid var(--border); border-radius:8px; padding:12px;">
                        <div style="font-size:0.78rem; color:var(--muted); margin-bottom:4px;">Telepített verzió</div>
                        <div id="sys-upd-cur-ver" style="font-size:1.25rem; font-weight:700;">—</div>
                    </div>
                    <div style="background:var(--ha-bg-subpanel, #151b23); border:1px solid var(--border); border-radius:8px; padding:12px;">
                        <div style="font-size:0.78rem; color:var(--muted); margin-bottom:4px;">Legújabb GitHub Release</div>
                        <div id="sys-upd-latest-ver" style="font-size:1.25rem; font-weight:700; color:var(--accent);">—</div>
                    </div>
                    <div style="background:var(--ha-bg-subpanel, #151b23); border:1px solid var(--border); border-radius:8px; padding:12px;">
                        <div style="font-size:0.78rem; color:var(--muted); margin-bottom:4px;">Utolsó ellenőrzés</div>
                        <div id="sys-upd-checked-at" style="font-size:0.95rem; font-weight:600; margin-top:4px;">—</div>
                    </div>
                </div>

                <div id="sys-upd-message-box" style="margin-bottom:14px; padding:10px 14px; border-radius:7px; border:1px solid var(--border); background:rgba(14,165,233,0.08); font-size:0.88rem;">
                    Verzióadatok lekérése folyamatban...
                </div>

                <div class="form-row">
                    <button type="button" class="btn btn-secondary" id="sys-upd-check-btn" onclick="SystemGeneralModule.checkUpdatesManual()">
                        🔍 Frissítések keresése most
                    </button>
                    <button type="button" class="btn" id="sys-upd-apply-btn" disabled onclick="SystemGeneralModule.startUpdateApply()">
                        ⬇️ Frissítés indítása
                    </button>
                    <a id="sys-upd-release-link" href="https://github.com/karolyia79/energetics-monitor/releases" target="_blank" rel="noopener noreferrer" class="btn btn-secondary" style="text-decoration:none; display:inline-flex; align-items:center;">
                        🌐 Megnyitás GitHubon
                    </a>
                </div>
                <div style="font-size:0.78rem; color:var(--muted); margin-top:10px;">
                    🛡️ Frissítés előtt a rendszer automatikusan SQLite biztonsági mentést készít a <code>data/backups/</code> mappába; az adatbázis, a HA token, a mentések és a <code>venv</code> érintetlen marad.
                </div>
            </div>

            <div class="card" id="sys-upd-notes-card" style="display:none;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; border-bottom:1px solid var(--border); padding-bottom:10px; margin-bottom:12px;">
                    <h2 id="sys-upd-notes-title" style="margin:0; border:none; padding:0;">📋 Kiadási jegyzet</h2>
                    <span id="sys-upd-published-at" style="font-size:0.8rem; color:var(--muted);"></span>
                </div>
                <div id="sys-upd-notes-body" style="white-space:pre-wrap; font-size:0.86rem; line-height:1.55; color:var(--text);"></div>
            </div>

            <div class="card" id="sys-upd-log-card" style="display:none;">
                <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--border); padding-bottom:10px; margin-bottom:10px;">
                    <h2 style="margin:0; border:none; padding:0;">📟 Frissítési folyamat naplója</h2>
                    <span id="sys-upd-job-badge" class="badge">Készenlét</span>
                </div>
                <div id="sys-upd-log-box" class="console-box" style="height:240px;"></div>
            </div>
        `;
    }

    function renderUpdateTabBadge(data) {
        if (!updateBtnEl) return;
        const available = Boolean(data && data.update_available);
        const latestVer = (data && data.latest_version) ? String(data.latest_version) : "";
        if (available) {
            updateBtnEl.innerHTML = `🔄 Frissítés <span class="badge badge-central" style="margin:0 0 0 4px; padding:1px 6px; font-size:0.7rem;">${esc(latestVer || "Új")}</span>`;
        } else {
            updateBtnEl.textContent = "🔄 Frissítés";
        }
    }

    function renderUpdateInfo(data) {
        if (!data) return;
        lastUpdateInfo = data;
        renderUpdateTabBadge(data);

        const curEl = document.getElementById("sys-upd-cur-ver");
        const latEl = document.getElementById("sys-upd-latest-ver");
        const chkEl = document.getElementById("sys-upd-checked-at");
        const pillEl = document.getElementById("sys-upd-status-pill");
        const msgEl = document.getElementById("sys-upd-message-box");
        const applyBtn = document.getElementById("sys-upd-apply-btn");
        const relLink = document.getElementById("sys-upd-release-link");
        const notesCard = document.getElementById("sys-upd-notes-card");
        const notesTitle = document.getElementById("sys-upd-notes-title");
        const notesBody = document.getElementById("sys-upd-notes-body");
        const pubEl = document.getElementById("sys-upd-published-at");

        if (curEl) {
            curEl.textContent = data.current_version || "v0.0.0";
        }
        if (latEl) {
            latEl.textContent = data.latest_version || "Nincs kiadás";
        }
        if (chkEl) {
            const cacheTxt = data.cached ? " (cache)" : "";
            chkEl.textContent = `${data.checked_at || "—"}${cacheTxt}`;
        }
        if (relLink && data.release_url) {
            relLink.href = data.release_url;
        }

        const jobState = (data.update_state && data.update_state.state) || "idle";
        const isBusy = jobState === "running" || jobState === "restarting";

        if (pillEl) {
            if (isBusy) {
                pillEl.className = "badge badge-win";
                pillEl.textContent = jobState === "restarting" ? "🔄 Újraindítás..." : "⏳ Frissítés folyamatban...";
            } else if (data.update_available) {
                pillEl.className = "badge badge-central";
                pillEl.textContent = `⬆️ Új verzió: ${data.latest_version}`;
            } else if (data.status === "no_release") {
                pillEl.className = "badge";
                pillEl.textContent = "ℹ️ Még nincs release";
            } else if (data.status === "error") {
                pillEl.className = "badge";
                pillEl.style.background = "rgba(239,68,68,0.18)";
                pillEl.style.color = "#f87171";
                pillEl.textContent = "⚠️ Ellenőrzési hiba";
            } else {
                pillEl.className = "badge badge-central";
                pillEl.textContent = "✅ Naprakész";
            }
            if (data.status !== "error") {
                pillEl.style.background = "";
                pillEl.style.color = "";
            }
        }

        if (msgEl) {
            msgEl.textContent = data.message || "—";
            if (data.update_available) {
                msgEl.style.borderColor = "rgba(16,185,129,0.45)";
                msgEl.style.background = "rgba(16,185,129,0.12)";
            } else if (data.status === "error") {
                msgEl.style.borderColor = "rgba(239,68,68,0.45)";
                msgEl.style.background = "rgba(239,68,68,0.12)";
            } else {
                msgEl.style.borderColor = "var(--border)";
                msgEl.style.background = "rgba(14,165,233,0.08)";
            }
        }

        if (applyBtn) {
            const canApply = Boolean(data.update_available && data.tarball_url && !isBusy);
            applyBtn.disabled = !canApply;
            applyBtn.style.opacity = canApply ? "1" : "0.5";
            applyBtn.textContent = isBusy
                ? "⏳ Frissítés folyamatban..."
                : (data.update_available ? `⬇️ Frissítés indítása (${data.latest_version})` : "✅ Nincs újabb verzió");
        }

        if (notesCard && notesBody && notesTitle) {
            if (data.latest_version && (data.release_notes || data.release_name)) {
                notesCard.style.display = "block";
                notesTitle.textContent = `📋 Kiadási jegyzet — ${data.release_name || data.latest_version}`;
                notesBody.textContent = data.release_notes || "Ehhez a kiadáshoz nincs részletes leírás megadva.";
                if (pubEl) {
                    pubEl.textContent = data.published_at ? `Kiadva: ${String(data.published_at).replace("T", " ").replace("Z", " UTC")}` : "";
                }
            } else {
                notesCard.style.display = "none";
            }
        }

        if (data.update_state && Array.isArray(data.update_state.logs) && data.update_state.logs.length > 0) {
            renderUpdateJobStatus(data.update_state);
            if (isBusy && !updateStatusTimer) {
                startPollingUpdateJob();
            }
        }
    }

    function renderUpdateJobStatus(st) {
        const logCard = document.getElementById("sys-upd-log-card");
        const logBox = document.getElementById("sys-upd-log-box");
        const badge = document.getElementById("sys-upd-job-badge");
        if (!logCard || !logBox) return;

        logCard.style.display = "block";
        logBox.textContent = (st.logs || []).join("\n") || "Folyamat indítása...";
        logBox.scrollTop = logBox.scrollHeight;

        if (badge) {
            const state = st.state || "idle";
            if (state === "running") {
                badge.className = "badge badge-win";
                badge.textContent = "⏳ Folyamatban";
            } else if (state === "restarting") {
                badge.className = "badge badge-central";
                badge.textContent = "🔄 Újraindítás...";
            } else if (state === "error") {
                badge.className = "badge";
                badge.style.background = "rgba(239,68,68,0.18)";
                badge.style.color = "#f87171";
                badge.textContent = "❌ Hiba";
            } else {
                badge.className = "badge badge-central";
                badge.textContent = "✅ Kész";
            }
        }
    }

    function waitForServerReconnect() {
        if (reconnectTimer) clearInterval(reconnectTimer);
        let attempts = 0;
        const maxAttempts = 30; // ~60 másodperc

        const logBox = document.getElementById("sys-upd-log-box");
        if (logBox) {
            logBox.textContent += "\n⏳ Várakozás a szolgáltatás újraindulására...";
            logBox.scrollTop = logBox.scrollHeight;
        }

        reconnectTimer = setInterval(async () => {
            attempts += 1;
            try {
                const res = await fetch(`/api/system/update/status?_t=${Date.now()}`, { cache: "no-store" });
                if (res.ok) {
                    const st = await res.json();
                    // Újraindulás után a friss folyamat állapota ismét "idle"
                    if (st.state === "idle") {
                        clearInterval(reconnectTimer);
                        reconnectTimer = null;
                        if (logBox) {
                            logBox.textContent += `\n✅ Szolgáltatás újra elérhető (${st.current_version || ""})! Oldal újratöltése...`;
                            logBox.scrollTop = logBox.scrollHeight;
                        }
                        if (typeof showToast === "function") {
                            showToast(`✅ Frissítés sikeres (${st.current_version || ""})! Újratöltés...`);
                        }
                        setTimeout(() => window.location.reload(), 1500);
                        return;
                    }
                }
            } catch (_) {
                // Amíg újraindul a szerver, a hálózati hiba természetes
            }

            if (attempts >= maxAttempts) {
                clearInterval(reconnectTimer);
                reconnectTimer = null;
                if (logBox) {
                    logBox.textContent += "\n⚠️ A szolgáltatás újraindulása elhúzódott — frissítsd manuálisan a böngészőt (Ctrl+F5).";
                }
            }
        }, 2000);
    }

    function startPollingUpdateJob() {
        if (updateStatusTimer) clearInterval(updateStatusTimer);
        updateStatusTimer = setInterval(async () => {
            try {
                const res = await fetch(`/api/system/update/status?_t=${Date.now()}`, { cache: "no-store" });
                if (!res.ok) return;
                const st = await res.json();
                renderUpdateJobStatus(st);

                if (st.state === "restarting") {
                    clearInterval(updateStatusTimer);
                    updateStatusTimer = null;
                    waitForServerReconnect();
                } else if (st.state === "error" || st.state === "done" || st.state === "idle") {
                    clearInterval(updateStatusTimer);
                    updateStatusTimer = null;
                    await checkUpdatesManual(true);
                }
            } catch (_) {
                // Ha a szerver épp leállt az újraindításhoz, átváltunk újracsatlakozás figyelésre
                clearInterval(updateStatusTimer);
                updateStatusTimer = null;
                waitForServerReconnect();
            }
        }, 1200);
    }

    async function checkUpdatesManual(silent = false) {
        const btn = document.getElementById("sys-upd-check-btn");
        if (btn) {
            btn.disabled = true;
            btn.textContent = "⏳ Ellenőrzés...";
        }
        try {
            let data = null;
            if (window.HaLayout && typeof window.HaLayout.checkForUpdates === "function") {
                data = await window.HaLayout.checkForUpdates(true);
            } else {
                const res = await fetch(`/api/system/update/check?force=1&_t=${Date.now()}`, { cache: "no-store" });
                if (res.ok) data = await res.json();
            }
            if (data) {
                renderUpdateInfo(data);
                if (!silent && typeof showToast === "function") {
                    showToast(data.message || "Frissítés-ellenőrzés kész.");
                }
            }
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = "🔍 Frissítések keresése most";
            }
        }
    }

    async function startUpdateApply() {
        const ver = (lastUpdateInfo && lastUpdateInfo.latest_version) || "legújabb verzió";
        if (!confirm(`Elindítod a frissítést a(z) ${ver} verzióra?\n\nA rendszer előtte biztonsági mentést készít az adatbázisról, frissíti a kódokat, majd automatikusan újraindítja a szolgáltatást (~10 mp).`)) {
            return;
        }

        const applyBtn = document.getElementById("sys-upd-apply-btn");
        if (applyBtn) {
            applyBtn.disabled = true;
            applyBtn.textContent = "⏳ Frissítés indítása...";
        }

        try {
            const res = await fetch("/api/system/update/apply", { method: "POST" });
            const data = await res.json();
            if (!res.ok) {
                if (typeof showToast === "function") {
                    showToast(`❌ ${data.detail || "Nem sikerült elindítani a frissítést."}`);
                }
                await checkUpdatesManual(true);
                return;
            }
            if (data.update_state) {
                renderUpdateJobStatus(data.update_state);
            }
            startPollingUpdateJob();
        } catch (err) {
            if (typeof showToast === "function") {
                showToast(`❌ Hálózati hiba: ${err.message}`);
            }
            if (applyBtn) {
                applyBtn.disabled = false;
                applyBtn.textContent = "⬇️ Frissítés indítása";
            }
        }
    }

    function setTabButtonActive(btn, active) {
        if (!btn) return;
        btn.classList.toggle("active", Boolean(active));
        if (!usesSubTabClass) {
            btn.classList.toggle("btn-secondary", !active);
        }
    }

    function showGeneralTab() {
        if (!generalBtnEl || !generalPanelEl) return;

        setTabButtonActive(generalBtnEl, true);
        setTabButtonActive(updateBtnEl, false);
        otherTabButtons.forEach((btn) => setTabButtonActive(btn, false));

        otherTabPanels.forEach((panel) => {
            panel.style.display = "none";
        });
        if (updatePanelEl) updatePanelEl.style.display = "none";

        generalPanelEl.style.display = "block";
        updateLiveUiState();
        renderSkinCards();
    }

    function hideGeneralTab() {
        if (!generalBtnEl || !generalPanelEl) return;
        setTabButtonActive(generalBtnEl, false);
        generalPanelEl.style.display = "none";
    }

    function showUpdateTab() {
        if (!updateBtnEl || !updatePanelEl) return;

        setTabButtonActive(updateBtnEl, true);
        setTabButtonActive(generalBtnEl, false);
        otherTabButtons.forEach((btn) => setTabButtonActive(btn, false));

        otherTabPanels.forEach((panel) => {
            panel.style.display = "none";
        });
        if (generalPanelEl) generalPanelEl.style.display = "none";

        updatePanelEl.style.display = "block";

        if (window.__eaUpdateStatus) {
            renderUpdateInfo(window.__eaUpdateStatus);
        } else {
            checkUpdatesManual(true);
        }
    }

    function hideUpdateTab() {
        if (!updateBtnEl || !updatePanelEl) return;
        setTabButtonActive(updateBtnEl, false);
        updatePanelEl.style.display = "none";
    }

    function injectTabsIntoSystemView() {
        if (initialized) return;

        const sysView = document.getElementById("view-system");
        if (!sysView) return;
        initialized = true;

        const candidateBars = Array.from(sysView.querySelectorAll("div")).filter((div) => {
            if (div.closest(".card")) return false;
            const btns = Array.from(div.children).filter((ch) => ch.tagName === "BUTTON");
            return btns.length >= 1 && btns.length <= 8;
        });

        let tabBar = candidateBars[0] || null;

        if (tabBar) {
            otherTabButtons = Array.from(tabBar.querySelectorAll("button"));
            usesSubTabClass = otherTabButtons.some((b) => b.classList.contains("sub-tab-btn"));
            otherTabPanels = Array.from(sysView.children).filter(
                (el) => el !== tabBar && el.tagName !== "H1" && el.tagName !== "H2"
            );
        } else {
            tabBar = document.createElement("div");
            tabBar.style.cssText = "display:flex; gap:8px; flex-wrap:wrap; margin-bottom:16px;";

            const existingBlocks = Array.from(sysView.children).filter(
                (el) => el.tagName !== "H1" && el.tagName !== "H2"
            );

            const advWrapper = document.createElement("div");
            advWrapper.id = "sys-tab-advanced-legacy";
            existingBlocks.forEach((el) => advWrapper.appendChild(el));

            const advBtn = document.createElement("button");
            advBtn.type = "button";
            advBtn.className = "btn btn-secondary";
            advBtn.textContent = "🔧 Rendszer & Kapcsolat";
            advBtn.addEventListener("click", () => {
                hideGeneralTab();
                hideUpdateTab();
                setTabButtonActive(advBtn, true);
                advWrapper.style.display = "block";
            });

            tabBar.appendChild(advBtn);
            sysView.appendChild(tabBar);
            sysView.appendChild(advWrapper);

            otherTabButtons = [advBtn];
            otherTabPanels = [advWrapper];
            usesSubTabClass = false;
        }

        // 1. Első fül: ⚙️ Általános
        generalBtnEl = document.createElement("button");
        generalBtnEl.type = "button";
        generalBtnEl.id = "sys-subbtn-general";
        generalBtnEl.className = usesSubTabClass ? "sub-tab-btn" : "btn";
        generalBtnEl.textContent = "⚙️ Általános";
        generalBtnEl.addEventListener("click", showGeneralTab);
        tabBar.insertBefore(generalBtnEl, tabBar.firstChild);

        // 2. Utolsó fül: 🔄 Frissítés
        updateBtnEl = document.createElement("button");
        updateBtnEl.type = "button";
        updateBtnEl.id = "sys-subbtn-update";
        updateBtnEl.className = usesSubTabClass ? "sub-tab-btn" : "btn btn-secondary";
        updateBtnEl.textContent = "🔄 Frissítés";
        updateBtnEl.addEventListener("click", showUpdateTab);
        tabBar.appendChild(updateBtnEl);

        // Meglévő fülek kattintására mindkét egyedi panel elrejtése
        otherTabButtons.forEach((btn) => {
            btn.addEventListener("click", () => {
                hideGeneralTab();
                hideUpdateTab();
            });
        });

        // Általános panel
        generalPanelEl = document.createElement("div");
        generalPanelEl.id = "sys-tab-general";
        generalPanelEl.innerHTML = buildGeneralPanelHtml();

        // Frissítés panel
        updatePanelEl = document.createElement("div");
        updatePanelEl.id = "sys-tab-update";
        updatePanelEl.style.display = "none";
        updatePanelEl.innerHTML = buildUpdatePanelHtml();

        if (tabBar.nextSibling) {
            sysView.insertBefore(generalPanelEl, tabBar.nextSibling);
            sysView.insertBefore(updatePanelEl, generalPanelEl.nextSibling);
        } else {
            sysView.appendChild(generalPanelEl);
            sysView.appendChild(updatePanelEl);
        }

        // Szinkron a ha_layout.js 15 perces háttérellenőrzésével
        window.addEventListener("ea-update-status", (ev) => {
            if (ev && ev.detail) {
                renderUpdateInfo(ev.detail);
            }
        });

        if (window.__eaUpdateStatus) {
            renderUpdateInfo(window.__eaUpdateStatus);
        }

        showGeneralTab();
    }

    // Azonnali skin alkalmazás már betöltéskor
    applySkin(getSavedSkin(), true);

    function init() {
        hookDashboardPolling();
        if (!isLiveRefreshEnabled() && window.DashboardShell && typeof window.DashboardShell.stopPolling === "function") {
            window.DashboardShell.stopPolling();
        }
        injectTabsIntoSystemView();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

    return {
        applySkin,
        setLiveRefresh,
        showGeneralTab,
        showUpdateTab,
        checkUpdatesManual,
        startUpdateApply,
        getSavedSkin,
        isLiveRefreshEnabled,
    };
})();
