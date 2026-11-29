window.HaLayout = (() => {
    const STORAGE_KEY = "ea_ha_sidebar_collapsed";
    let initialized = false;
    let navButtons = [];

    const ICONS = {
        menu: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`,
        bolt: `<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>`,
        dashboard: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>`,
        entities: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1.5"/><circle cx="4" cy="12" r="1.5"/><circle cx="4" cy="18" r="1.5"/></svg>`,
        settings: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>`,
        system: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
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

        // Ha a korábbi jobb oldali konténer kiürült a Dashboard almenü sorában, elrejtjük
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

        // 3. Eredeti felső menüpontok áthelyezése a bal oldali sávba
        navButtons = buttons;
        buttons.forEach((btn) => {
            const labelText = (btn.textContent || "").replace(/^[^\p{L}\p{N}]+/u, "").trim() || btn.textContent.trim();
            const iconSvg = pickIconForLabel(labelText);
            btn.dataset.haViewKey = detectViewKeyFromButton(btn);
            btn.innerHTML = `<span class="ha-nav-icon">${iconSvg}</span><span>${labelText}</span>`;
            btn.addEventListener("click", () => {
                setTimeout(syncActiveNav, 20);
            });
            sidebarNav.appendChild(btn);
        });

        // Régi fejléc elrejtése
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
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", buildLayout);
    } else {
        buildLayout();
    }

    return { toggleSidebar, setCollapsed, syncActiveNav };
})();