window.DashboardShell = (() => {
    const TABS = {
        overview: {
            partial: "/static/partials/dashboard/tab_overview.html",
            moduleName: "DashboardOverviewTab"
        },
        heating: {
            partial: "/static/partials/dashboard/tab_heating.html",
            moduleName: "DashboardHeatingTab"
        },
        rooms: {
            partial: "/static/partials/dashboard/tab_rooms.html",
            moduleName: "DashboardRoomsTab"
        },
        solar: {
            partial: "/static/partials/dashboard/tab_solar.html",
            moduleName: "DashboardSolarTab"
        }
    };

    let currentTab = "overview";
    let pollTimer = null;

    async function init() {
        await switchTab(currentTab);
        startPolling();
    }

    function stopPolling() {
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
    }

    function startPolling() {
        stopPolling();
        pollTimer = setInterval(() => {
            const dashView = document.getElementById("view-dashboard");
            if (dashView && dashView.style.display !== "none") {
                refreshCurrentTab();
            } else {
                stopPolling();
            }
        }, 10000);
    }

    async function switchTab(tabKey) {
        if (!TABS[tabKey]) return;
        currentTab = tabKey;

        Object.keys(TABS).forEach((k) => {
            const panel = document.getElementById(`dash-tab-${k}`);
            const btn = document.getElementById(`dash-subbtn-${k}`);
            if (panel) panel.style.display = (k === tabKey) ? "block" : "none";
            if (btn) {
                btn.classList.toggle("btn-secondary", k !== tabKey);
            }
        });

        const container = document.getElementById(`dash-tab-${tabKey}`);
        const spec = TABS[tabKey];

        if (container && !container.dataset.loaded) {
            const resp = await fetch(spec.partial);
            if (resp.ok) {
                container.innerHTML = await resp.text();
                container.dataset.loaded = "1";
            } else {
                container.innerHTML = `
                    <div class="card">
                        <h3>🚧 Fejlesztés alatt</h3>
                        <p style="color:var(--muted);">Ez az alfül még nem került létrehozásra (${spec.partial}).</p>
                    </div>
                `;
                return;
            }
        }

        await refreshCurrentTab();
    }

    async function refreshCurrentTab() {
        const spec = TABS[currentTab];
        const mod = spec ? window[spec.moduleName] : null;
        if (mod && typeof mod.refresh === "function") {
            await mod.refresh();
        }
    }

    function setStatusText(text, isOnline) {
        const el = document.getElementById("dash-status-indicator");
        if (!el) return;
        el.textContent = text;
        el.style.color = isOnline ? "var(--success, #22c55e)" : "var(--muted)";
    }

    return { init, switchTab, refreshCurrentTab, setStatusText, stopPolling };
})();