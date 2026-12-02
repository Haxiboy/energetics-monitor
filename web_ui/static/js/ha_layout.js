window.HaLayout = (() => {
    const STORAGE_KEY = "ea_ha_sidebar_collapsed";
    const UPDATE_POLL_MS = 15 * 60 * 1000; // 15 perc
    let initialized = false;
    let navButtons = [];
    let updateBannerEl = null;
    let systemUpdateBadgeEl = null;
    let updatePollTimer = null;

    const ICONS = {
        menu: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`,
        bolt: `<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>`,
        dashboard: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>`,
        entities: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1.5"/><circle cx="4" cy="12" r="1.5"/><circle cx="4" cy="18" r="1.5"/></svg>`,
        settings: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>`,
        system: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
        update: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><polyline points="5 12 12 5 19 12"/></svg>`,
        collapse: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>`,
    };

    function pickIconForLabel(text) {
        const low = String(text || "").toLowerCase();
        if (low.includes("dashboard") || low.includes("áttekint")) return ICONS.dashboard;
        if (low.includes("entit")) return ICONS.entities;
        if (low.includes("rendszer")) return ICONS.system;
        if (low.includes("beállít") || low.includes("beallit")) return ICONS.settings;
        return ICONS.dashboard;
    }

    function detectViewKeyFromButton(btn) {
        const onclickAttr = String(btn.getAttribute("onclick") || "");
        const dataView = String(btn.dataset.view || btn.dataset.tab || "");
        const combined = `${onclickAttr} ${dataView} ${btn.id || ""} ${btn.textContent || ""}`.toLowerCase();

        if (combined.includes("dashboard")) return "dashboard";
        if (combined.includes("entit")) return "entities";
        if (combined.includes("rendszer") || combined.includes("system")) return "system";
        if (combined.includes("beállít") || combined.includes("beallit") || combined.includes("settings")) return "settings";
        return "";
    }

    function setCollapsed(collapsed) {
        document.body.classList.toggle("ha-sidebar-collapsed", Boolean(collapsed));
        try {
            localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0");
        } catch (_) {}
    }

    function toggleSidebar() {
        const isCurrentlyCollapsed = document.body.classList.contains("ha-sidebar-collapsed");
        setCollapsed(!isCurrentlyCollapsed);
    }

    function syncActiveNav() {
        if (!navButtons.length) return;

        let matchedByView = null;
        for (const btn of navButtons) {
            const vKey = btn.dataset.haViewKey;
            if (!vKey) continue;
            const viewEl = document.getElementById(`view-${vKey}`);
            if (viewEl && viewEl.style.display !== "none" && viewEl.offsetParent !== null) {
                matchedByView = btn;
                break;
            }
        }

        navButtons.forEach((btn) => {
            let isActive = false;
            if (matchedByView) {
                isActive = btn === matchedByView;
            } else {
                const cls = btn.className || "";
                isActive =
                    cls.includes("active") ||
                    (cls.includes("btn") && !cls.includes("btn-secondary"));
            }
            btn.classList.toggle("ha-nav-active", isActive);
        });
    }

    function findLegacyHeaderAndButtons() {
        const allButtons = Array.from(document.querySelectorAll("button, a.tab-btn, a.nav-item"));
        const primaryNavBtns = allButtons.filter((el) => {
            if (el.closest("#ha-sidebar-nav") || el.closest("#ha-top-header")) return false;
            const txt = (el.textContent || "").trim().toLowerCase();
            return (
                txt === "dashboard" ||
                txt.includes("ha entit") ||
                txt === "beállítások" ||
                txt === "rendszerbeállítások"
            );
        });

        if (primaryNavBtns.length === 0) {
            return { headerEl: null, buttons: [] };
        }

        const firstBtn = primaryNavBtns[0];
        let navContainer = firstBtn.parentElement;
        while (navContainer && navContainer !== document.body) {
            const containedCount = primaryNavBtns.filter((b) => navContainer.contains(b)).length;
            if (containedCount === primaryNavBtns.length) {
                break;
            }
            navContainer = navContainer.parentElement;
        }

        let headerEl = navContainer;
        while (headerEl && headerEl.parentElement && headerEl.parentElement !== document.body) {
            const tag = headerEl.tagName.toLowerCase();
            const cls = (headerEl.className || "").toLowerCase();
            if (tag === "header" || tag === "nav" || cls.includes("header") || cls.includes("navbar") || cls.includes("topbar")) {
                break;
            }
            if (headerEl.parentElement.classList.contains("container")) {
                break;
            }
            headerEl = headerEl.parentElement;
        }

        const orderedBtns = navContainer
            ? Array.from(navContainer.querySelectorAll("button, a")).filter((el) => {
                  const txt = (el.textContent || "").trim();
                  return txt.length > 0 && primaryNavBtns.includes(el);
              })
            : primaryNavBtns;

        return { headerEl, buttons: orderedBtns };
    }

    function moveStatusAndRefreshToHeader(headerRightEl, workspaceEl) {
        if (!headerRightEl) return;

        const statusEl = document.getElementById("dash-status-indicator");
        const oldStatusParent = statusEl ? statusEl.parentElement : null;

        let refreshBtn = null;
        if (oldStatusParent) {
            refreshBtn = Array.from(oldStatusParent.querySelectorAll("button")).find((b) => {
                const txt = (b.textContent || "").toLowerCase();
                const oc = String(b.getAttribute("onclick") || "").toLowerCase();
                return txt.includes("frissít") || oc.includes("refreshcurrenttab");
            }) || null;
        }

        if (!refreshBtn && workspaceEl) {
            const dashScope = document.getElementById("view-dashboard") || workspaceEl;
            refreshBtn = Array.from(dashScope.querySelectorAll("button")).find((b) => {
                const txt = (b.textContent || "").toLowerCase();
                const oc = String(b.getAttribute("onclick") || "").toLowerCase();
                return txt.includes("frissít") || oc.includes("refreshcurrenttab");
            }) || null;
        }

        const oldBtnParent = refreshBtn ? refreshBtn.parentElement : null;

        if (statusEl) {
            statusEl.style.cssText += "; font-size:0.82rem; font-weight:500; padding:5px 11px; border-radius:999px; background:rgba(255,255,255,0.05); border:1px solid var(--ha-border); white-space:nowrap;";
            headerRightEl.appendChild(statusEl);
        }

        if (refreshBtn) {
            refreshBtn.style.padding = "6px 12px";
            refreshBtn.style.fontSize = "0.82rem";
            refreshBtn.style.whiteSpace = "nowrap";
            headerRightEl.appendChild(refreshBtn);
        }

        [oldStatusParent, oldBtnParent].forEach((parentEl) => {
            if (
                parentEl &&
                parentEl !== headerRightEl &&
                parentEl.id !== "view-dashboard" &&
                parentEl.children.length === 0 &&
                (parentEl.textContent || "").trim() === ""
            ) {
                parentEl.style.display = "none";
            }
        });
    }

    function openUpdateTab() {
        if (typeof window.switchTopNav === "function") {
            window.switchTopNav("system");
        } else {
            const sysBtn = document.getElementById("top-btn-system");
            if (sysBtn) sysBtn.click();
        }
        setTimeout(() => {
            if (window.SystemGeneralModule && typeof window.SystemGeneralModule.showUpdateTab === "function") {
                window.SystemGeneralModule.showUpdateTab();
            }
            syncActiveNav();
        }, 40);
    }

    function applyUpdateBadge(data) {
        const available = Boolean(data && data.update_available);
        const latestVer = (data && data.latest_version) ? String(data.latest_version) : "";

        if (systemUpdateBadgeEl) {
            if (available) {
                systemUpdateBadgeEl.textContent = latestVer ? `⬆ ${latestVer}` : "Új";
                systemUpdateBadgeEl.style.display = "inline-flex";
                systemUpdateBadgeEl.title = `Új kiadás érhető el: ${latestVer}`;
            } else {
                systemUpdateBadgeEl.style.display = "none";
            }
        }

        if (updateBannerEl) {
            if (available) {
                updateBannerEl.style.display = "flex";
                const verSpan = updateBannerEl.querySelector("#ha-sidebar-update-ver");
                if (verSpan) verSpan.textContent = latestVer || "Új kiadás";
                updateBannerEl.title = `Új GitHub release érhető el (${latestVer}) — kattints a frissítéshez`;
            } else {
                updateBannerEl.style.display = "none";
            }
        }
    }

    async function checkForUpdates(force = false) {
        try {
            const url = `/api/system/update/check?force=${force ? "1" : "0"}&_t=${Date.now()}`;
            const res = await fetch(url, { cache: "no-store" });
            if (!res.ok) return null;
            const data = await res.json();
            window.__eaUpdateStatus = data;
            applyUpdateBadge(data);
            window.dispatchEvent(new CustomEvent("ea-update-status", { detail: data }));
            return data;
        } catch (_) {
            return null;
        }
    }

    function startUpdateAutoCheck() {
        if (updatePollTimer) clearInterval(updatePollTimer);
        // Első ellenőrzés kis késleltetéssel, hogy a fő oldal gyorsan betöltsön
        setTimeout(() => checkForUpdates(false), 1500);
        // Automatikus 15 perces háttérellenőrzés
        updatePollTimer = setInterval(() => {
            checkForUpdates(false);
        }, UPDATE_POLL_MS);
    }

    function buildLayout() {
        if (initialized || document.getElementById("ha-app-shell")) return;
        initialized = true;

        document.title = "Energetics monitor";

        const { headerEl, buttons } = findLegacyHeaderAndButtons();

        // 1. Új felső HA fejléc létrehozása
        const topHeader = document.createElement("header");
        topHeader.id = "ha-top-header";
        topHeader.innerHTML = `
            <div class="ha-header-left">
                <button type="button" id="ha-sidebar-toggle" title="Oldalsáv nyitása / bezárása" aria-label="Menü váltása">
                    ${ICONS.menu}
                </button>
                <div class="ha-brand-wrap">
                    <span class="ha-brand-logo">${ICONS.bolt}</span>
                    <span class="ha-brand-title">Energetics monitor</span>
                </div>
            </div>
            <div id="ha-header-right" style="display:flex; align-items:center; gap:10px; flex-wrap:nowrap;"></div>
        `;

        // 2. Oldalsáv és fő munkaterület létrehozása
        const appShell = document.createElement("div");
        appShell.id = "ha-app-shell";

        const sidebar = document.createElement("aside");
        sidebar.id = "ha-sidebar";
        sidebar.innerHTML = `
            <nav id="ha-sidebar-nav" aria-label="Főmenü"></nav>
            <div style="padding: 8px 10px 0 10px;">
                <button type="button" id="ha-sidebar-update-banner" style="display:none; width:100%; align-items:center; gap:9px; padding:9px 11px; border-radius:8px; border:1px solid rgba(16,185,129,0.45); background:rgba(16,185,129,0.14); color:#34d399; cursor:pointer; font-size:0.82rem; font-weight:600; text-align:left; transition:background 0.15s ease;">
                    <span class="ha-nav-icon" style="display:inline-flex; flex-shrink:0; color:#34d399;">${ICONS.update}</span>
                    <span style="display:flex; flex-direction:column; line-height:1.25; overflow:hidden;">
                        <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">Új frissítés</span>
                        <span id="ha-sidebar-update-ver" style="font-size:0.74rem; opacity:0.9; font-weight:700;"></span>
                    </span>
                </button>
            </div>
            <div class="ha-sidebar-footer">
                <button type="button" class="ha-collapse-hint-btn" id="ha-sidebar-collapse-footer">
                    ${ICONS.collapse}
                    <span>Menü elrejtése</span>
                </button>
            </div>
        `;

        const workspace = document.createElement("main");
        workspace.id = "ha-main-workspace";

        const sidebarNav = sidebar.querySelector("#ha-sidebar-nav");
        updateBannerEl = sidebar.querySelector("#ha-sidebar-update-banner");
        if (updateBannerEl) {
            updateBannerEl.addEventListener("click", openUpdateTab);
        }

        // 3. Eredeti felső menüpontok áthelyezése a bal oldali sávba
        navButtons = buttons;
        buttons.forEach((btn) => {
            const labelText = (btn.textContent || "").replace(/^[^\p{L}\p{N}]+/u, "").trim() || btn.textContent.trim();
            const iconSvg = pickIconForLabel(labelText);
            const vKey = detectViewKeyFromButton(btn);
            btn.dataset.haViewKey = vKey;

            if (vKey === "system") {
                btn.innerHTML = `<span class="ha-nav-icon">${iconSvg}</span><span style="flex:1; text-align:left;">${labelText}</span><span id="ha-nav-update-badge" style="display:none; align-items:center; padding:1px 6px; border-radius:999px; font-size:0.68rem; font-weight:700; background:#10b981; color:#ffffff; margin-left:4px; white-space:nowrap;"></span>`;
                systemUpdateBadgeEl = btn.querySelector("#ha-nav-update-badge");
            } else {
                btn.innerHTML = `<span class="ha-nav-icon">${iconSvg}</span><span>${labelText}</span>`;
            }

            btn.addEventListener("click", () => {
                setTimeout(syncActiveNav, 20);
            });
            sidebarNav.appendChild(btn);
        });

        if (headerEl && headerEl !== document.body) {
            headerEl.style.display = "none";
        }

        // 4. Fő tartalmi blokkok áthelyezése a teljes szélességű munkaterületre
        const bodyChildren = Array.from(document.body.children);
        bodyChildren.forEach((el) => {
            const tag = el.tagName.toLowerCase();
            if (tag === "script" || tag === "style" || tag === "datalist") return;
            if (el === headerEl) return;
            const compPos = window.getComputedStyle(el).position;
            if (compPos === "fixed") return;
            workspace.appendChild(el);
        });

        appShell.appendChild(sidebar);
        appShell.appendChild(workspace);

        document.body.insertBefore(appShell, document.body.firstChild);
        document.body.insertBefore(topHeader, appShell);

        // 5. Élő HA státuszjelző és Frissítés gomb áthelyezése a felső fejléc jobb oldalára
        const headerRight = topHeader.querySelector("#ha-header-right");
        moveStatusAndRefreshToHeader(headerRight, workspace);

        // Események és mentett összecsukott állapot visszatöltése
        topHeader.querySelector("#ha-sidebar-toggle").addEventListener("click", toggleSidebar);
        sidebar.querySelector("#ha-sidebar-collapse-footer").addEventListener("click", () => setCollapsed(true));

        try {
            if (localStorage.getItem(STORAGE_KEY) === "1") {
                setCollapsed(true);
            }
        } catch (_) {}

        syncActiveNav();

        const viewObserver = new MutationObserver(() => {
            syncActiveNav();
        });
        viewObserver.observe(workspace, {
            attributes: true,
            attributeFilter: ["style", "class"],
            subtree: true,
        });

        // 15 perces automatikus GitHub release figyelő indítása
        startUpdateAutoCheck();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", buildLayout);
    } else {
        buildLayout();
    }

    return {
        toggleSidebar,
        setCollapsed,
        syncActiveNav,
        checkForUpdates,
        applyUpdateBadge,
        openUpdateTab,
    };
})();
