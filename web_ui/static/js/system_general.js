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
    let otherTabButtons = [];
    let otherTabPanels = [];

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

    function showGeneralTab() {
        if (!generalBtnEl || !generalPanelEl) return;

        generalBtnEl.classList.remove("btn-secondary");
        generalBtnEl.classList.add("active");

        otherTabButtons.forEach((btn) => {
            btn.classList.add("btn-secondary");
            btn.classList.remove("active");
        });

        otherTabPanels.forEach((panel) => {
            panel.style.display = "none";
        });

        generalPanelEl.style.display = "block";
        updateLiveUiState();
        renderSkinCards();
    }

    function hideGeneralTab() {
        if (!generalBtnEl || !generalPanelEl) return;
        generalBtnEl.classList.add("btn-secondary");
        generalBtnEl.classList.remove("active");
        generalPanelEl.style.display = "none";
    }

    function injectGeneralTabIntoSystemView() {
        if (initialized) return;

        const sysView = document.getElementById("view-system");
        if (!sysView) return;
        initialized = true;

        // Megkeressük a Rendszerbeállítások almenü-sávját (ha már létezik)
        const candidateBars = Array.from(sysView.querySelectorAll("div")).filter((div) => {
            if (div.closest(".card")) return false;
            const btns = Array.from(div.children).filter((ch) => ch.tagName === "BUTTON");
            return btns.length >= 1 && btns.length <= 8;
        });

        let tabBar = candidateBars[0] || null;

        if (tabBar) {
            otherTabButtons = Array.from(tabBar.querySelectorAll("button"));
            otherTabPanels = Array.from(sysView.children).filter(
                (el) => el !== tabBar && el.tagName !== "H1" && el.tagName !== "H2"
            );
        } else {
            // Ha a Rendszerbeállítások alatt még nincsenek alfül-gombok, létrehozzuk az almenü-sávot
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
                advBtn.classList.remove("btn-secondary");
                advBtn.classList.add("active");
                advWrapper.style.display = "block";
            });

            tabBar.appendChild(advBtn);
            sysView.appendChild(tabBar);
            sysView.appendChild(advWrapper);

            otherTabButtons = [advBtn];
            otherTabPanels = [advWrapper];
        }

        // Első fül: ⚙️ Általános gomb létrehozása és beszúrása legelőre
        generalBtnEl = document.createElement("button");
        generalBtnEl.type = "button";
        generalBtnEl.id = "sys-subbtn-general";
        generalBtnEl.className = "btn";
        generalBtnEl.textContent = "⚙️ Általános";
        generalBtnEl.addEventListener("click", showGeneralTab);

        tabBar.insertBefore(generalBtnEl, tabBar.firstChild);

        // Meglévő fülek kattintására az Általános panel elrejtése
        otherTabButtons.forEach((btn) => {
            btn.addEventListener("click", () => {
                hideGeneralTab();
            });
        });

        // Általános panel létrehozása közvetlenül a tabBar után
        generalPanelEl = document.createElement("div");
        generalPanelEl.id = "sys-tab-general";
        generalPanelEl.innerHTML = buildGeneralPanelHtml();

        if (tabBar.nextSibling) {
            sysView.insertBefore(generalPanelEl, tabBar.nextSibling);
        } else {
            sysView.appendChild(generalPanelEl);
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
        injectGeneralTabIntoSystemView();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

    return { applySkin, setLiveRefresh, showGeneralTab, getSavedSkin, isLiveRefreshEnabled };
})();