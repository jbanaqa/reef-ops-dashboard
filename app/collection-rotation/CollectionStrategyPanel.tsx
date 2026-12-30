"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { skippedPinLabels, type PinSkipReason } from "./pin-status";

import {
  STRATEGY_LABELS,
  STRATEGY_PRESETS,
  type RotationStrategy,
} from "@/lib/collection-rotation-scoring";

function sourceLabel(source: string) {
  if (source === "SHOPIFY_REPORTS") return "Shopify reports";
  if (source === "SHOPIFY_REPORTS (prior period)") return "Shopify reports (prior period)";
  return source.replaceAll("_", " ");
}

type CollectionOption = {
  id: string;
  title: string;
  productsCount: number;
  isStarred: boolean;
  isEnabled: boolean;
};

// A named, shop-wide custom weight orientation - saved once from this panel,
// reusable both here (apply to whichever collection is active) and in the
// bulk assignment bar (apply to many collections at once).
type WeightPreset = {
  id: string;
  name: string;
  performanceWeight: number;
  exposureWeight: number;
  freshnessWeight: number;
  explorationWeight: number;
  updatedAt: string;
};

type Strategy = RotationStrategy;

type Settings = {
  strategy: Strategy;
  performanceWeight: number;
  exposureWeight: number;
  freshnessWeight: number;
  explorationWeight: number;
  analyticsLookbackDays: number;
};

type RotationPreview = {
  seed: string;
  scores: PreviewScore[];
  runHistoryCount: number;
  outOfStockCount: number;
  archivedCount: number;
  latestSyncs: Array<{ source: string; completedAt: string | null; rowCount: number }>;
  appliedPins: PreviewPin[];
  skippedPins: Array<PreviewPin & { reason: PinSkipReason }>;
};

type PreviewPin = { shopifyProductId: string; zone: string; position: number };

type PreviewScore = {
  productId: string;
  title: string;
  score: number;
  performance: number;
  exposure: number;
  freshness: number;
  exploration: number;
  ageDays: number;
  previousPosition: number;
  proposedPosition: number;
  metrics: {
    productViews: number;
    listViews: number;
    listClicks: number;
    addsToCart: number;
    purchases: number;
    unitsSold: number;
    revenue: number;
    sources: string[];
    newestSyncAt: string | null;
  };
  breakdown: {
    performance: {
      unitsRank: number;
      unitsWeight: number;
      revenueRank: number;
      revenueWeight: number;
    };
    exposure: {
      appearedInRuns: number;
      totalRuns: number;
      averageOpportunityPercent: number;
      usedCurrentPositionFallback: boolean;
    };
    freshness: {
      ageDays: number;
      halfLifeDays: number;
    };
    exploration: {
      seed: string;
      productId: string;
    };
  };
};

const SCORE_FACTOR_COPY: Record<
  "performance" | "exposure" | "freshness" | "exploration",
  string
> = {
  performance:
    "Units sold and revenue vs. the rest of this collection — built entirely from Shopify Reports data, no page-view tracking required.",
  exposure:
    "Products that appeared farther down the eligible list get a higher score.",
  freshness:
    "How recently this product was added — fades out over about a month.",
  exploration:
    "A small, reproducible random nudge so the order isn't fully locked in.",
};

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatSyncedAt(value: string | null) {
  if (!value) return "Never synced";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function FactorDetail({
  factorKey,
  score,
}: {
  factorKey: "performance" | "exposure" | "freshness" | "exploration";
  score: PreviewScore;
}) {
  if (factorKey === "performance") {
    const performance = score.breakdown.performance;
    const rows: Array<{ label: string; rank: number; weight: number }> = [
      {
        label: "Units sold (log-scaled)",
        rank: performance.unitsRank,
        weight: performance.unitsWeight,
      },
      {
        label: "Revenue (log-scaled)",
        rank: performance.revenueRank,
        weight: performance.revenueWeight,
      },
    ];

    return (
      <ul className="rotation-score-subbreakdown">
        {rows.map((row) => (
          <li key={row.label}>
            <span>{row.label}</span>
            <strong>
              {row.rank} pct · {row.weight}%
            </strong>
          </li>
        ))}
      </ul>
    );
  }

  if (factorKey === "exposure") {
    const exposure = score.breakdown.exposure;
    return (
      <p className="rotation-score-subbreakdown-note">
        {exposure.usedCurrentPositionFallback
          ? `No recent eligible appearances. The current position gives an estimated ${exposure.averageOpportunityPercent}% exposure.`
          : `Eligible in ${exposure.appearedInRuns} of ${exposure.totalRuns} saved rotations. Estimated exposure averaged ${exposure.averageOpportunityPercent}% across those appearances.`}
      </p>
    );
  }

  if (factorKey === "freshness") {
    const freshness = score.breakdown.freshness;
    return (
      <p className="rotation-score-subbreakdown-note">
        {freshness.ageDays} days old → 100 × e^(-{freshness.ageDays}/
        {freshness.halfLifeDays}) = {score.freshness}
      </p>
    );
  }

  const exploration = score.breakdown.exploration;
  return (
    <p className="rotation-score-subbreakdown-note">
      Deterministic hash of &ldquo;{exploration.seed}:{exploration.productId}
      &rdquo; → {score.exploration}. Each product gets the same nudge until
      the seed changes.
    </p>
  );
}

function ScoreBreakdown({
  score,
  weights,
}: {
  score: PreviewScore;
  weights: {
    performanceWeight: number;
    exposureWeight: number;
    freshnessWeight: number;
    explorationWeight: number;
  };
}) {
  const factors: Array<{
    key: "performance" | "exposure" | "freshness" | "exploration";
    label: string;
    value: number;
    weight: number;
  }> = [
    {
      key: "performance",
      label: "Performance",
      value: score.performance,
      weight: weights.performanceWeight,
    },
    {
      key: "exposure",
      label: "Exposure",
      value: score.exposure,
      weight: weights.exposureWeight,
    },
    {
      key: "freshness",
      label: "Freshness",
      value: score.freshness,
      weight: weights.freshnessWeight,
    },
    {
      key: "exploration",
      label: "Exploration",
      value: score.exploration,
      weight: weights.explorationWeight,
    },
  ];

  return (
    <div className="rotation-score-detail">
      <div className="rotation-score-detail-section">
        <h5>Raw data behind this score</h5>
        <div className="rotation-score-detail-grid">
          <div>
            <span>Purchases</span>
            <strong>{weights.performanceWeight ? score.metrics.purchases.toLocaleString() : "—"}</strong>
          </div>
          <div>
            <span>Units sold</span>
            <strong>{weights.performanceWeight ? score.metrics.unitsSold.toLocaleString() : "—"}</strong>
          </div>
          <div>
            <span>Revenue</span>
            <strong>{weights.performanceWeight ? formatCurrency(score.metrics.revenue) : "—"}</strong>
          </div>
          <div>
            <span>Product age</span>
            <strong>
              {score.ageDays === 0 ? "Added today" : `${score.ageDays}d old`}
            </strong>
          </div>
        </div>
        <p className="rotation-score-detail-note">
          {weights.performanceWeight
            ? `${score.metrics.sources.map(sourceLabel).join(", ")} · Last synced ${formatSyncedAt(score.metrics.newestSyncAt)}`
            : "Sales were excluded because performance has zero weight."}
        </p>
      </div>

      <div className="rotation-score-detail-section">
        <h5>Ranking factors</h5>
        <div className="rotation-score-factor-grid">
          {factors.filter((factor) => factor.weight > 0).map((factor) => (
            <div key={factor.key} className="rotation-score-factor">
              <div className="rotation-score-factor-heading">
                <strong>{factor.label}</strong>
                <span>
                  {factor.value} × {factor.weight}%
                </span>
              </div>
              <p>{SCORE_FACTOR_COPY[factor.key]}</p>
              <FactorDetail factorKey={factor.key} score={score} />
            </div>
          ))}
        </div>
      </div>

      <div className="rotation-score-detail-section">
        <h5>The math</h5>
        <p className="rotation-score-formula">
          (
          {factors.filter((factor) => factor.weight > 0)
            .map((factor) => `${factor.value} × ${factor.weight}`)
            .join(" + ")}
          ) ÷ 100 = <strong>{score.score}</strong>
        </p>
      </div>
    </div>
  );
}

// Weight presets now live in lib/collection-rotation-scoring.ts (the same
// module the server uses to score products), so the picker and the actual
// scoring engine can never drift out of sync with each other.
function presetWeights(
  strategy: Exclude<Strategy, "CUSTOM">,
): Omit<Settings, "strategy" | "analyticsLookbackDays"> {
  const preset = STRATEGY_PRESETS[strategy];

  return {
    performanceWeight: preset.performance,
    exposureWeight: preset.exposure,
    freshnessWeight: preset.freshness,
    explorationWeight: preset.exploration,
  };
}

const STRATEGY_COPY: Record<Strategy, string> = {
  BALANCED:
    "Balances recent demand with fair exposure, newer products, and controlled exploration.",
  PERFORMANCE:
    "Favors units sold and revenue while retaining some rotation.",
  DISCOVERY:
    "Gives buried and newer products more opportunity without ignoring performance.",
  RANDOM:
    "Randomizes eligible products around available pins.",
  CUSTOM: "Use your own weights. The four values must add up to 100.",
};

async function readJson<T>(response: Response): Promise<T> {
  const data = (await response.json()) as T & { error?: string; ok?: boolean };
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || "The request failed.");
  }
  return data;
}

export default function CollectionStrategyPanel({
  collections,
  onPreviewSeedChange,
  requestedCollectionId,
  active = true,
}: {
  collections: CollectionOption[];
  requestedCollectionId?: string;
  active?: boolean;
  onPreviewSeedChange?: (collectionId: string, seed: string | null) => void;
}) {
  const orderedCollections = useMemo(
    () =>
      [...collections].sort(
        (first, second) =>
          Number(second.isStarred) - Number(first.isStarred) ||
          Number(second.isEnabled) - Number(first.isEnabled) ||
          first.title.localeCompare(second.title),
      ),
    [collections],
  );
  const [collectionId, setCollectionId] = useState("");
  const [settings, setSettings] = useState<Settings>({
    strategy: "BALANCED",
    analyticsLookbackDays: 30,
    ...presetWeights("BALANCED"),
  });
  const [previewMeta, setPreviewMeta] = useState<RotationPreview | null>(null);
  const scores = previewMeta?.scores ?? [];
  const salesReport = previewMeta?.latestSyncs.find((sync) => sync.source === "SHOPIFY_REPORTS");
  const appliedPins = useMemo(
    () => new Set(previewMeta?.appliedPins.map((pin) => pin.shopifyProductId)),
    [previewMeta],
  );
  // The server returns eligible products in proposed order, including pins.
  const [viewAllProducts, setViewAllProducts] = useState(false);
  const [productSearch, setProductSearch] = useState("");
  const [productPage, setProductPage] = useState(0);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [availability, setAvailability] = useState({
    shopifyReports: true,
    ga4: false,
  });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  // Saved weight presets are shop-wide (not per-collection), so they're
  // loaded once on mount rather than every time the active collection
  // changes.
  const [weightPresets, setWeightPresets] = useState<WeightPreset[]>([]);
  const [presetName, setPresetName] = useState("");
  const [presetsError, setPresetsError] = useState("");

  const loadWeightPresets = () => {
    fetch("/api/collection-rotation/weight-presets", { cache: "no-store" })
      .then((response) =>
        readJson<{ ok: true; presets: WeightPreset[] }>(response),
      )
      .then((data) => setWeightPresets(data.presets))
      .catch(() => {
        // Non-fatal - the rest of the panel still works without saved
        // presets, so this fails silently rather than blocking the page.
      });
  };

  useEffect(() => {
    if (active) loadWeightPresets();
  }, [active]);

  function applyWeightPreset(preset: WeightPreset) {
    setSettings((current) => ({
      ...current,
      strategy: "CUSTOM",
      performanceWeight: preset.performanceWeight,
      exposureWeight: preset.exposureWeight,
      freshnessWeight: preset.freshnessWeight,
      explorationWeight: preset.explorationWeight,
    }));
    resetPreview();
  }

  async function saveWeightPreset() {
    const name = presetName.trim();
    if (!name || weightTotal !== 100) return;
    setPresetsError("");

    try {
      const data = await readJson<{ ok: true; preset: WeightPreset }>(
        await fetch("/api/collection-rotation/weight-presets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            performanceWeight: settings.performanceWeight,
            exposureWeight: settings.exposureWeight,
            freshnessWeight: settings.freshnessWeight,
            explorationWeight: settings.explorationWeight,
          }),
        }),
      );
      setWeightPresets((current) => {
        const withoutExisting = current.filter(
          (preset) => preset.id !== data.preset.id,
        );
        return [...withoutExisting, data.preset].sort((first, second) =>
          first.name.localeCompare(second.name),
        );
      });
      setPresetName("");
    } catch (saveError) {
      setPresetsError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save this orientation.",
      );
    }
  }

  async function deleteWeightPreset(preset: WeightPreset) {
    setPresetsError("");
    const previous = weightPresets;
    setWeightPresets((current) =>
      current.filter((item) => item.id !== preset.id),
    );

    try {
      await readJson(
        await fetch(
          `/api/collection-rotation/weight-presets?id=${encodeURIComponent(preset.id)}`,
          { method: "DELETE" },
        ),
      );
    } catch (deleteError) {
      setWeightPresets(previous);
      setPresetsError(
        deleteError instanceof Error
          ? deleteError.message
          : "Could not delete this orientation.",
      );
    }
  }

  const activeCollectionId =
    requestedCollectionId || collectionId || orderedCollections[0]?.id || "";

  const resetPreview = useCallback(() => {
    setPreviewMeta(null);
    setProductPage(0);
    setMessage("");
    setError("");
    if (activeCollectionId) onPreviewSeedChange?.(activeCollectionId, null);
  }, [activeCollectionId, onPreviewSeedChange]);

  useEffect(() => {
    if (!activeCollectionId) return;
    let cancelled = false;

    Promise.resolve().then(() => {
      if (!cancelled) {
        setBusy("settings");
        setSettingsLoaded(false);
        resetPreview();

        setViewAllProducts(false);
        setProductSearch("");
      }
    });

    Promise.all([
      fetch(
        `/api/collection-rotation/strategy?collectionId=${encodeURIComponent(activeCollectionId)}`,
        { cache: "no-store" },
      ).then((response) =>
        readJson<{ ok: true; settings: Settings }>(response),
      ),
      fetch("/api/collection-rotation/analytics", { cache: "no-store" }).then(
        (response) =>
          readJson<{
            ok: true;
            availability: { shopifyReports: boolean; ga4: boolean };
          }>(response),
      ),
    ])
      .then(([strategyData, analyticsData]) => {
        if (cancelled) return;
        setSettings(strategyData.settings);
        setAvailability(analyticsData.availability);
        setSettingsLoaded(true);
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load strategy.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setBusy("");
      });

    return () => {
      cancelled = true;
    };
  }, [activeCollectionId, resetPreview]);

  const weightTotal =
    settings.performanceWeight +
    settings.exposureWeight +
    settings.freshnessWeight +
    settings.explorationWeight;

  const PRODUCTS_PER_PAGE = 25;
  const normalizedProductSearch = productSearch.trim().toLowerCase();
  const filteredAllScores =
    viewAllProducts && normalizedProductSearch
      ? scores.filter((score) =>
          score.title.toLowerCase().includes(normalizedProductSearch),
        )
      : scores;
  const totalProductPages = Math.max(
    1,
    Math.ceil(filteredAllScores.length / PRODUCTS_PER_PAGE),
  );
  const safeProductPage = Math.min(productPage, totalProductPages - 1);
  const displayedScores = viewAllProducts
    ? filteredAllScores.slice(
        safeProductPage * PRODUCTS_PER_PAGE,
        safeProductPage * PRODUCTS_PER_PAGE + PRODUCTS_PER_PAGE,
      )
    : scores.slice(0, 12);

  function chooseStrategy(strategy: Strategy) {
    setSettings((current) => ({
      ...current,
      strategy,
      ...(strategy === "CUSTOM" ? {} : presetWeights(strategy)),
    }));
    resetPreview();
  }

  function updateWeight(field: keyof Settings, value: number) {
    setSettings((current) => ({
      ...current,
      strategy: "CUSTOM",
      [field]: Math.min(100, Math.max(0, Math.round(value || 0))),
    }));
    resetPreview();
  }

  async function saveSettings() {
    if (!activeCollectionId || weightTotal !== 100) return;
    setBusy("save");
    setError("");
    setMessage("");

    try {
      await readJson(
        await fetch("/api/collection-rotation/strategy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            collectionId: activeCollectionId,
            ...settings,
          }),
        }),
      );
      setMessage("Strategy saved for future rotations.");
      return true;
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save strategy.",
      );
      return false;
    } finally {
      setBusy("");
    }
  }

  async function buildPreview() {
    if (!activeCollectionId) return;
    setBusy("preview");
    resetPreview();

    try {
      const saved = await saveSettings();
      if (!saved) return;
      setBusy("preview");
      const data = await readJson<{
        ok: true;
        preview: RotationPreview;
      }>(
        await fetch(
          `/api/collection-rotation/preview?collectionId=${encodeURIComponent(activeCollectionId)}`,
          { cache: "no-store" },
        ),
      );
      setPreviewMeta(data.preview);

      if (data.preview.scores.length > 0) onPreviewSeedChange?.(activeCollectionId, data.preview.seed);
      setMessage(
        "Strategy saved. This preview leaves Shopify’s order unchanged. Availability, sales and recent rotations can change the final order.",
      );
    } catch (previewError) {
      setError(
        previewError instanceof Error
          ? previewError.message
          : "Could not build preview.",
      );
    } finally {
      setBusy("");
    }
  }

  async function syncAnalytics() {
    setBusy("analytics");
    resetPreview();

    try {
      const sources = ["SHOPIFY_REPORTS", ...(availability.ga4 ? ["GA4"] : [])];
      const data = await readJson<{
        ok: true;
        results: Array<{ source: string; rowCount: number; error?: string }>;
      }>(
        await fetch("/api/collection-rotation/analytics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sources,
            lookbackDays: settings.analyticsLookbackDays,
          }),
        }),
      );
      setMessage(
        `${settings.analyticsLookbackDays}-day analytics refreshed. ${data.results
          .map((result) => result.error ? result.error : `${sourceLabel(result.source)} · ${result.rowCount} ${result.rowCount === 1 ? "row" : "rows"}`)
          .join(" · ")}.`,
      );
    } catch (syncError) {
      setError(
        syncError instanceof Error
          ? syncError.message
          : "Analytics sync failed.",
      );
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="card card-padded rotation-strategy">
      <div className="rotation-section-heading">
        <div>
          <h3 className="card-title">
            {collections.find((c) => c.id === activeCollectionId)?.title || "Ranking strategy"}
          </h3>
          <p className="card-description">
            Preview saves your strategy for future rotations. Available pins take priority.
          </p>
        </div>
        {!requestedCollectionId && (
          <label className="rotation-strategy-collection">
            <span className="form-label">Collection to tune</span>
            <select
              className="form-select"
              value={activeCollectionId}
              disabled={Boolean(busy)}
              onChange={(event) => setCollectionId(event.target.value)}
            >
              {orderedCollections.map((collection) => (
                <option key={collection.id} value={collection.id}>
                  {collection.title} ({collection.productsCount})
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="rotation-strategy-grid">
        {(
          [
            "BALANCED",
            "PERFORMANCE",
            "DISCOVERY",
            "RANDOM",
            "CUSTOM",
          ] as Strategy[]
        ).map((strategy) => (
          <button
            key={strategy}
            type="button"
            className={`rotation-strategy-option ${
              settings.strategy === strategy ? "is-active" : ""
            }`}
            aria-pressed={settings.strategy === strategy}
            disabled={Boolean(busy) || !settingsLoaded}
            onClick={() => chooseStrategy(strategy)}
          >
            <strong>{STRATEGY_LABELS[strategy]}</strong>
            <span>{STRATEGY_COPY[strategy]}</span>
          </button>
        ))}
      </div>

      <div className="rotation-weight-grid">
        {(
          [
            ["performanceWeight", "Recent performance"],
            ["exposureWeight", "Exposure opportunity"],
            ["freshnessWeight", "Freshness"],
            ["explorationWeight", "Exploration"],
          ] as Array<[keyof Settings, string]>
        ).map(([field, label]) => (
          <label key={field}>
            <span className="form-label">{label}</span>
            <input
              aria-label={label + " weight slider"}
              type="range"
              min="0"
              max="100"
              value={settings[field]}
              disabled={settings.strategy !== "CUSTOM" || Boolean(busy)}
              onChange={(event) =>
                updateWeight(field, Number(event.target.value))
              }
            />
            <span className="rotation-weight-input">
              <input
                type="number"
                min="0"
                max="100"
                value={settings[field]}
                disabled={settings.strategy !== "CUSTOM" || Boolean(busy)}
                onChange={(event) =>
                  updateWeight(field, Number(event.target.value))
                }
              />
              <span>%</span>
            </span>
          </label>
        ))}
      </div>

      <details className="rotation-weight-presets cr-presets">
        <summary>
          Reusable weight presets
          {weightPresets.length ? ` (${weightPresets.length})` : ""}
        </summary>
        <div className="rotation-weight-presets-heading">
          <strong>Save a custom ranking mix</strong>
          <span>
            Save the weights above under a name to reuse them later, on this
            collection or several at once from the automation panel.
          </span>
        </div>

        {weightPresets.length > 0 ? (
          <div className="rotation-weight-preset-chips">
            {weightPresets.map((preset) => (
              <div key={preset.id} className="rotation-weight-preset-chip">
                <button
                  type="button"
                  className="rotation-weight-preset-apply"
                  disabled={Boolean(busy) || !settingsLoaded}
                  title={`${preset.performanceWeight}/${preset.exposureWeight}/${preset.freshnessWeight}/${preset.explorationWeight} (performance/exposure/freshness/exploration)`}
                  onClick={() => applyWeightPreset(preset)}
                >
                  {preset.name}
                </button>
                <button
                  type="button"
                  className="rotation-weight-preset-delete"
                  aria-label={`Delete "${preset.name}"`}
                  onClick={() => void deleteWeightPreset(preset)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="rotation-weight-presets-empty">No saved presets yet.</p>
        )}

        {presetsError ? (
          <p className="rotation-alert rotation-alert-error">{presetsError}</p>
        ) : null}

        <div className="rotation-weight-preset-save">
          <input
            type="text"
            aria-label="Preset name"
            className="form-input"
            value={presetName}
            onChange={(event) => setPresetName(event.target.value)}
            placeholder="Preset name, e.g. Clearance"
            maxLength={60}
            disabled={settings.strategy !== "CUSTOM"}
          />
          <button
            type="button"
            className="button button-secondary"
            disabled={
              !presetName.trim() ||
              weightTotal !== 100 ||
              settings.strategy !== "CUSTOM"
            }
            onClick={() => void saveWeightPreset()}
          >
            Save as preset
          </button>
        </div>
        {settings.strategy !== "CUSTOM" ? (
          <p className="rotation-weight-presets-empty">
            Switch to Custom above to save the current weights as a new preset.
          </p>
        ) : null}
      </details>

      <div className="rotation-data-bar">
        <div>
          <strong>Data window</strong>
          <select
            aria-label="Analytics data window"
            className="form-select"
            value={settings.analyticsLookbackDays}
            disabled={Boolean(busy) || !settingsLoaded}
            onChange={(event) => {
              const analyticsLookbackDays = Number(event.target.value);
              setSettings((current) => ({ ...current, analyticsLookbackDays }));
              resetPreview();
            }}
          >
            <option value={14}>Last 14 days</option>
            <option value={30}>Last 30 days</option>
            <option value={60}>Last 60 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </div>
        <p>
          {settings.performanceWeight === 0
            ? "This strategy does not use sales."
            : salesReport?.completedAt
              ? `Preview used the ${settings.analyticsLookbackDays}-day Shopify report synced ${formatSyncedAt(salesReport.completedAt)}.`
              : "Preview checks the selected Shopify sales window. Refresh analytics if the report is missing or stale."}
        </p>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => void syncAnalytics()}
          disabled={Boolean(busy) || !settingsLoaded}
        >
          {busy === "analytics" ? "Refreshing..." : "Refresh analytics"}
        </button>
      </div>

      {weightTotal !== 100 ? (
        <p className="rotation-alert rotation-alert-error">
          Custom weights currently total {weightTotal}%. They must total 100%.
        </p>
      ) : null}
      {error ? (
        <p className="rotation-alert rotation-alert-error">{error}</p>
      ) : null}
      {message ? (
        <p className="rotation-alert rotation-alert-success">{message}</p>
      ) : null}

      <div className="rotation-strategy-actions">
        <button
          type="button"
          className="button button-secondary"
          disabled={Boolean(busy) || !settingsLoaded || weightTotal !== 100}
          onClick={() => void saveSettings()}
        >
          {busy === "save" ? "Saving..." : "Save strategy"}
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={Boolean(busy) || !settingsLoaded || weightTotal !== 100}
          onClick={() => void buildPreview()}
        >
          {busy === "preview" ? "Building preview..." : "Preview next rotation"}
        </button>
      </div>

      {previewMeta ? (
        <div className="rotation-score-preview">
          <div className="rotation-score-heading">
            <div>
              <h4>
                {!scores.length ? "No eligible products" : viewAllProducts
                  ? "Proposed product order"
                  : `First ${Math.min(12, scores.length)} in proposed order`}
              </h4>
              <p>
                {scores.length
                  ? "Fixed positions can place a product ahead of one with a higher score."
                  : "The collection has no products available for ranking."}
              </p>
            </div>
            <span className="rotation-confidence">
              {scores.length} eligible
            </span>
          </div>

          {previewMeta.skippedPins.length > 0 && (
            <div className="cr-pin-notice">
              <strong>Skipped pins</strong> · These resume automatically when eligible.
              <ul>
                {previewMeta.skippedPins.map((pin) => (
                  <li key={`${pin.zone}-${pin.position}`}>
                    {pin.zone === "TOP" ? "Top" : "Bottom"} {pin.position} · {skippedPinLabels[pin.reason]}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(previewMeta.outOfStockCount > 0 || previewMeta.archivedCount > 0) ? (
            <p className="rotation-score-detail-note rotation-out-of-stock-note rotation-score-oos-summary">
              {[
                previewMeta.outOfStockCount > 0
                  ? `${previewMeta.outOfStockCount} out-of-stock product${previewMeta.outOfStockCount === 1 ? "" : "s"}`
                  : null,
                previewMeta.archivedCount > 0
                  ? `${previewMeta.archivedCount} archived or unpublished product${previewMeta.archivedCount === 1 ? "" : "s"}`
                  : null,
              ]
                .filter(Boolean)
                .join(" and ")}{" "}
              excluded from scoring and placed after eligible products.
            </p>
          ) : null}

          {scores.length > 0 && <div className="rotation-score-view-controls">
            <div className="rotation-score-view-toggle">
              <button
                type="button"
                className={`rotation-score-view-option${viewAllProducts ? "" : " is-active"}`}
                aria-pressed={!viewAllProducts}
                onClick={() => {
                  if (viewAllProducts) setProductPage(0);
                  setViewAllProducts(false);
                }}
              >
                Top 12
              </button>
              <button
                type="button"
                className={`rotation-score-view-option${viewAllProducts ? " is-active" : ""}`}
                aria-pressed={viewAllProducts}
                onClick={() => {
                  if (!viewAllProducts) setProductPage(0);
                  setViewAllProducts(true);
                }}
              >
                View all products
              </button>
            </div>
            {viewAllProducts ? (
              <input
                type="search"
                className="form-input rotation-score-search"
                value={productSearch}
                aria-label="Search preview products"
                onChange={(event) => {
                  const query = event.target.value;
                  if (query.trim().toLowerCase() !== normalizedProductSearch) setProductPage(0);
                  setProductSearch(query);
                }}
                placeholder="Search by product title"
              />
            ) : null}
          </div>}

          <div className="cr-ranked-products">
            {displayedScores.map((score) => (
              <div key={score.productId} className="cr-ranked-product">
                <div className="cr-ranked-main">
                  <span className="cr-rank-number">
                    {score.proposedPosition}
                  </span>
                  <div>
                    <h4>{score.title}</h4>
                    <p>
                      Previously #{score.previousPosition} <span>→</span>{" "}
                      Proposed #{score.proposedPosition}
                      {appliedPins.has(score.productId) && " · Pinned"}
                    </p>
                  </div>
                  <strong className="cr-score-value">
                    {score.score}
                    <small>overall score</small>
                  </strong>
                </div>
                <div className="cr-score-factors">
                  <span>
                    Performance <strong>{salesReport ? score.performance : "—"}</strong>
                  </span>
                  <span>
                    Exposure <strong>{score.exposure}</strong>
                  </span>
                  <span>
                    Freshness <strong>{score.freshness}</strong>
                  </span>
                  <span>
                    Exploration <strong>{score.exploration}</strong>
                  </span>
                </div>
                <details>
                  <summary>
                    Why this position? ·{" "}
                    {score.metrics.sources.length
                      ? score.metrics.sources.map(sourceLabel).join(", ")
                      : salesReport ? "No reported sales" : "No sales report used"}
                  </summary>
                  <ScoreBreakdown score={score} weights={settings} />
                </details>
              </div>
            ))}
            {scores.length > 0 && displayedScores.length === 0 && (
              <p>No products match this search.</p>
            )}
          </div>

          {viewAllProducts && scores.length > 0 ? (
            <div className="rotation-score-pagination">
              <button
                type="button"
                className="button button-secondary"
                disabled={safeProductPage === 0}
                onClick={() =>
                  setProductPage((current) => Math.max(0, current - 1))
                }
              >
                Previous
              </button>
              <span>
                Page {safeProductPage + 1} of {totalProductPages}
                {" · "}
                {filteredAllScores.length} product
                {filteredAllScores.length === 1 ? "" : "s"}
                {normalizedProductSearch ? " matched" : " total"}
              </span>
              <button
                type="button"
                className="button button-secondary"
                disabled={safeProductPage >= totalProductPages - 1}
                onClick={() =>
                  setProductPage((current) =>
                    Math.min(totalProductPages - 1, current + 1),
                  )
                }
              >
                Next
              </button>
            </div>
          ) : null}

          <p className="rotation-score-note">
            Exposure estimates visibility from eligible positions in the last 3 days,
            giving extra weight to the first 12 spots
            ({previewMeta?.runHistoryCount ?? 0} saved rotation{previewMeta?.runHistoryCount === 1 ? "" : "s"}).
          </p>
        </div>
      ) : null}
    </section>
  );
}
