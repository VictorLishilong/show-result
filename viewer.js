"use strict";

const dialog = document.querySelector("#roi-viewer");
const title = dialog.querySelector("h2");
const casesSelect = dialog.querySelector("#roi-case");
const views = [...dialog.querySelectorAll("[data-layer]")];
const zoomButtons = [...dialog.querySelectorAll("[data-zoom]")];
const status = dialog.querySelector("[role=status]");
const scale = dialog.querySelector("#roi-scale");
const scaleBar = dialog.querySelector("#roi-scale-bar");
const scaleText = dialog.querySelector("#roi-scale-text");
const spacing = dialog.querySelector("#roi-spacing");
const tissueLegend = dialog.querySelector("#roi-tissue-legend");
const inflammationLegend = dialog.querySelector("#roi-inflammation-legend");

let casesRequest;
let viewer;
let trigger;
let revision = 0;
let tissue = false;
let activeLayer = "rgb";
let applyLayer;

function loadCases() {
    casesRequest ??= fetch("p429/zoom/cases.json").then(response => {
        if (!response.ok) throw new Error("ROI index is unavailable");
        return response.json();
    }).catch(error => {
        casesRequest = undefined;
        throw error;
    });
    return casesRequest;
}

function enableTools(enabled) {
    for (const control of [...views, ...zoomButtons]) control.disabled = !enabled;
    scale.hidden = !enabled;
}

function startViewer(id, layer, detail) {
    const generation = ++revision;
    viewer?.destroy();
    enableTools(false);
    status.textContent = "正在加载切片…";
    activeLayer = layer;
    const base = `p429/zoom/${id}/`;
    const overlayBase = tissue ? `tissue/masks/${id}/` : base;
    const availability = Object.fromEntries(
        Object.entries(detail.tiles).map(([level, names]) => [level, new Set(names)])
    );
    const instance = OpenSeadragon({
        id: "roi-canvas",
        showNavigationControl: false,
        showNavigator: true,
        navigatorPosition: "TOP_RIGHT",
        maxZoomPixelRatio: 2,
        tileSources: {
            width: detail.width,
            height: detail.height,
            tileSize: detail.tile_size,
            tileOverlap: 0,
            minLevel: detail.min_level,
            maxLevel: detail.max_level,
            tileExists: (level, x, y) => availability[level]?.has(`${x}_${y}`) ?? false,
            getTileUrl: (level, x, y) => `${base}${level}/${x}_${y}.webp`,
        },
    });
    viewer = instance;
    spacing.textContent = `图像最高分辨率 ${detail.microns_per_pixel.toFixed(3)} µm/px。滚动或双指缩放，拖动查看。`;
    const overlay = new Image();
    overlay.alt = "";
    overlay.className = "roi-overlay";
    overlay.setAttribute("aria-hidden", "true");

    applyLayer = next => {
        activeLayer = next;
        overlay.style.visibility = "hidden";
        status.textContent = "";
        for (const button of views) button.setAttribute("aria-pressed", String(button.dataset.layer === next));
        if (next === "rgb") {
            overlay.removeAttribute("src");
            return;
        }
        overlay.onload = () => {
            if (generation === revision && activeLayer === next) overlay.style.visibility = "visible";
        };
        overlay.onerror = () => {
            if (generation === revision && activeLayer === next) status.textContent = "叠层加载失败，请重新选择。";
        };
        overlay.src = `${overlayBase}${next}.png`;
        if (overlay.complete && overlay.naturalWidth) overlay.style.visibility = "visible";
    };

    function updateScale() {
        if (!instance.viewport || generation !== revision) return;
        const ratio = instance.viewport.viewportToImageZoom(instance.viewport.getZoom());
        const pixels = microns => microns * ratio / detail.microns_per_pixel;
        const value = [2000, 1000, 500, 200, 100, 50, 20, 10, 5].find(x => pixels(x) <= 120) ?? 5;
        scaleBar.style.width = `${pixels(value)}px`;
        scaleText.textContent = `${value} µm`;
    }

    instance.addOnceHandler("open", () => {
        if (generation !== revision) return;
        instance.addOverlay({
            element: overlay,
            location: new OpenSeadragon.Rect(0, 0, 1, detail.height / detail.width),
            checkResize: false,
        });
        enableTools(true);
        applyLayer(activeLayer);
        updateScale();
    });
    instance.addHandler("update-viewport", updateScale);
    instance.addHandler("open-failed", () => {
        if (generation === revision) status.textContent = "切片加载失败，请关闭后重新打开。";
    });
}

async function openRoi({caseId, layer, isTissue}, button) {
    const loading = ++revision;
    tissue = isTissue;
    trigger = button;
    title.textContent = tissue ? "P33 组织分割 ROI" : "P429 肾间质炎症 ROI";
    views.find(control => control.dataset.layer === "prediction").textContent = tissue ? "P33 预测" : "P429 预测";
    tissueLegend.hidden = !tissue;
    inflammationLegend.hidden = tissue;
    casesSelect.disabled = true;
    casesSelect.replaceChildren();
    enableTools(false);
    spacing.textContent = "";
    status.textContent = "正在加载切片…";
    dialog.showModal();
    try {
        const cases = await loadCases();
        if (!dialog.open || loading !== revision) return;
        const ids = Object.keys(cases).filter(id => !tissue || id.startsWith("roi-")).sort();
        const id = ids.includes(caseId) ? caseId : tissue ? "roi-01" : "test-01";
        for (const key of ids) {
            const group = key.startsWith("test-") ? "保留测试" : "开发验证";
            casesSelect.add(new Option(`${group} ${key.slice(-2)}`, key));
        }
        casesSelect.value = id;
        casesSelect.disabled = false;
        casesSelect.onchange = () => startViewer(casesSelect.value, activeLayer, cases[casesSelect.value]);
        startViewer(id, views.some(control => control.dataset.layer === layer) ? layer : "rgb", cases[id]);
    } catch (error) {
        if (!dialog.open || loading !== revision) return;
        status.textContent = "高清查看器加载失败，请关闭后重试。";
        console.error(error);
    }
}

for (const button of document.querySelectorAll("[data-roi]")) {
    button.addEventListener("click", () => openRoi({
        caseId: button.dataset.roi,
        layer: button.dataset.view,
        isTissue: button.dataset.task === "tissue",
    }, button));
}
for (const button of views) button.addEventListener("click", () => applyLayer(button.dataset.layer));
for (const button of zoomButtons) {
    button.addEventListener("click", () => {
        const viewport = viewer.viewport;
        if (button.dataset.zoom === "home") viewport.goHome();
        else viewport.zoomBy(button.dataset.zoom === "in" ? 1.43 : 0.7);
        viewport.applyConstraints();
    });
}
dialog.addEventListener("close", () => {
    revision++;
    viewer?.destroy();
    viewer = undefined;
    trigger?.focus({preventScroll: true});
});

const entry = new URLSearchParams(location.search);
if (entry.has("case")) {
    openRoi({caseId: entry.get("case"), layer: entry.get("view"), isTissue: entry.get("task") === "tissue"});
}
