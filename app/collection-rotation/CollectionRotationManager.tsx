"use client";
import RotationDrawer from "./RotationDrawer";
import BulkStrategyEditor from "./BulkStrategyEditor";
import CollectionAutomationPanel from "./CollectionAutomationPanel";
import CollectionStrategyPanel from "./CollectionStrategyPanel";
import { skippedPinLabels, type ProductAvailability } from "./pin-status";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  STRATEGY_LABELS,
  type RotationStrategy,
} from "@/lib/collection-rotation-scoring";

type CollectionSummary = {
  id: string;
  legacyResourceId: string;
  title: string;
  handle: string;
  sortOrder: string;
  productsCount: number;
  isStarred: boolean;
  isEnabled: boolean;
  strategy: string;
  controlledTopCount: number;
  controlledAssignedCount: number;
  controlledBottomCount: number;
  controlledBottomAssignedCount: number;
  lastShuffledAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  canUndo: boolean;
};

function strategyLabel(strategy: string) {
  return STRATEGY_LABELS[strategy as RotationStrategy] ?? "Balanced";
}

type BatchResult = {
  collectionId: string;
  collectionTitle: string;
  status: "Waiting" | "Shuffling" | "Completed" | "Failed";
  message: string | null;
};

type ControlProduct = {
  id: string;
  title: string;
  handle: string;
  imageUrl: string | null;
  availability: ProductAvailability;
};

type ControlAssignment = {
  position: number;
  productId: string;
};

// "TOP" pins count down from the front of the collection (position 1 = the
// very first slot); "BOTTOM" pins count up from the end (position 1 = the
// very last slot, position 2 = second-to-last, etc.) - mirrors the zone
// concept in applyControlledPositions() on the server.
type ControlZone = "TOP" | "BOTTOM";

type ControlEditor = {
  controlRevision: string;
  collectionId: string;
  collectionTitle: string;
  positionLimit: number;
  controlledTopCount: number;
  assignments: ControlAssignment[];
  controlledBottomCount: number;
  bottomAssignments: ControlAssignment[];
  products: ControlProduct[];
};

function lastAssignedPosition(assignments: ControlAssignment[]) {
  return assignments.reduce((max, item) => Math.max(max, item.position), 0);
}

type HistoryRunProductRef = {
  productId: string;
  title: string | null;
};

type HistoryRun = {
  id: string;
  triggerType: string;
  status: string;
  productCount: number;
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
  undoneAt: string | null;
  movesCount: number | null;
  topBefore: HistoryRunProductRef[];
  topAfter: HistoryRunProductRef[];
};

type HistoryModalState = {
  collectionId: string;
  collectionTitle: string;
  runs: HistoryRun[];
};

type SortMode = "count-desc" | "count-asc" | "alphabetical" | "recent";

type FilterMode = "all" | "starred";

function formatDate(value: string | null) {
  if (!value) {
    return "Never";
  }

  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

async function readResponse<T>(response: Response): Promise<T> {
  const data: unknown = await response.json();

  if (typeof data !== "object" || data === null) {
    throw new Error("The server returned an invalid response.");
  }

  const responseData = data as {
    ok?: unknown;
    error?: unknown;
  };

  if (!response.ok || responseData.ok === false) {
    const message =
      typeof responseData.error === "string"
        ? responseData.error
        : "The request failed.";

    throw new Error(message);
  }

  return data as T;
}

export default function CollectionRotationManager() {
  const [workspace, setWorkspace] = useState("");
  const [editingCollectionId, setEditingCollectionId] = useState("");
  const [bulkTargets, setBulkTargets] = useState<CollectionSummary[]>([]);
  const [collections, setCollections] = useState<CollectionSummary[]>([]);

  const [selectedCollectionIds, setSelectedCollectionIds] = useState<string[]>(
    [],
  );

  const [searchTerm, setSearchTerm] = useState("");

  const [filterMode, setFilterMode] = useState<FilterMode>("starred");

  const [sortMode, setSortMode] = useState<SortMode>("count-desc");

  const [batchResults, setBatchResults] = useState<BatchResult[]>([]);

  const [controlEditor, setControlEditor] = useState<ControlEditor | null>(
    null,
  );

  const [selectedControlSlot, setSelectedControlSlot] = useState<{
    zone: ControlZone;
    position: number;
  } | null>(null);

  const [productSearch, setProductSearch] = useState("");

  const [isLoadingCollections, setIsLoadingCollections] = useState(true);

  const [isShufflingBatch, setIsShufflingBatch] = useState(false);

  const [isLoadingControlEditor, setIsLoadingControlEditor] = useState(false);

  const [isSavingControlEditor, setIsSavingControlEditor] = useState(false);

  const [historyModal, setHistoryModal] = useState<HistoryModalState | null>(
    null,
  );

  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const [expandedHistoryRunId, setExpandedHistoryRunId] = useState<
    string | null
  >(null);

  const [activeStarId, setActiveStarId] = useState<string | null>(null);

  const [activeUndoId, setActiveUndoId] = useState<string | null>(null);

  const [batchProgress, setBatchProgress] = useState("");

  const [errorMessage, setErrorMessage] = useState("");

  const [successMessage, setSuccessMessage] = useState("");

  const [previewSeed, setPreviewSeed] = useState<{
    collectionId: string;
    seed: string;
  } | null>(null);

  const updatePreviewSeed = useCallback((collectionId: string, seed: string | null) => {
    setPreviewSeed(seed ? { collectionId, seed } : null);
  }, []);

  const loadCollections = useCallback(async () => {
    setIsLoadingCollections(true);
    setErrorMessage("");

    try {
      const response = await fetch("/api/collection-rotation/collections", {
        method: "GET",
        cache: "no-store",
      });

      const data = await readResponse<{
        ok: true;
        collections: CollectionSummary[];
      }>(response);

      setCollections(data.collections);

      setSelectedCollectionIds((currentIds) =>
        currentIds.filter((collectionId) =>
          data.collections.some((collection) => collection.id === collectionId),
        ),
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Failed to load collections.",
      );
    } finally {
      setIsLoadingCollections(false);
    }
  }, []);

  useEffect(() => {
    void loadCollections();
  }, [loadCollections]);

  const visibleCollections = useMemo(() => {
    const normalizedSearch = searchTerm.trim().toLowerCase();

    const filtered = collections.filter((collection) => {
      if (filterMode === "starred" && !collection.isStarred) {
        return false;
      }

      if (!normalizedSearch) {
        return true;
      }

      return (
        collection.title.toLowerCase().includes(normalizedSearch) ||
        collection.handle.toLowerCase().includes(normalizedSearch)
      );
    });

    return [...filtered].sort((first, second) => {
      if (first.isStarred !== second.isStarred) {
        return first.isStarred ? -1 : 1;
      }

      if (sortMode === "count-desc") {
        return (
          second.productsCount - first.productsCount ||
          first.title.localeCompare(second.title)
        );
      }

      if (sortMode === "count-asc") {
        return (
          first.productsCount - second.productsCount ||
          first.title.localeCompare(second.title)
        );
      }

      if (sortMode === "recent") {
        const firstTime = first.lastShuffledAt
          ? new Date(first.lastShuffledAt).getTime()
          : 0;

        const secondTime = second.lastShuffledAt
          ? new Date(second.lastShuffledAt).getTime()
          : 0;

        return (
          secondTime - firstTime || first.title.localeCompare(second.title)
        );
      }

      return first.title.localeCompare(second.title);
    });
  }, [collections, filterMode, searchTerm, sortMode]);

  const selectedIdSet = useMemo(
    () => new Set(selectedCollectionIds),
    [selectedCollectionIds],
  );

  const selectedCollections = useMemo(
    () => collections.filter((collection) => selectedIdSet.has(collection.id)),
    [collections, selectedIdSet],
  );

  const allVisibleEligibleSelected = useMemo(() => {
    const eligible = visibleCollections.filter(
      (collection) => collection.productsCount >= 2,
    );

    return (
      eligible.length > 0 &&
      eligible.every((collection) => selectedIdSet.has(collection.id))
    );
  }, [visibleCollections, selectedIdSet]);

  const controlProductsById = useMemo(
    () => new Map(controlEditor?.products.map((product) => [product.id, product])),
    [controlEditor?.products],
  );
  const eligibleProductCount = useMemo(
    () => controlEditor?.products.filter((product) => product.availability === "AVAILABLE").length ?? 0,
    [controlEditor?.products],
  );
  const wouldDropPins = controlEditor && (
    lastAssignedPosition(controlEditor.assignments) > controlEditor.controlledTopCount ||
    lastAssignedPosition(controlEditor.bottomAssignments) > controlEditor.controlledBottomCount
  );
  const filteredControlProducts = useMemo(() => {
    if (!controlEditor) {
      return [];
    }

    const normalizedSearch = productSearch.trim().toLowerCase();

    const isCurrentSlot = (zone: ControlZone, position: number) =>
      selectedControlSlot?.zone === zone &&
      selectedControlSlot?.position === position;

    const assignedIds = new Set([
      ...controlEditor.assignments
        .filter((assignment) => !isCurrentSlot("TOP", assignment.position))
        .map((assignment) => assignment.productId),
      ...controlEditor.bottomAssignments
        .filter((assignment) => !isCurrentSlot("BOTTOM", assignment.position))
        .map((assignment) => assignment.productId),
    ]);

    return controlEditor.products
      .filter((product) => product.availability !== "MISSING" && !assignedIds.has(product.id))
      .filter((product) => {
        if (!normalizedSearch) {
          return true;
        }

        return (
          product.title.toLowerCase().includes(normalizedSearch) ||
          product.handle.toLowerCase().includes(normalizedSearch)
        );
      });
  }, [controlEditor, productSearch, selectedControlSlot]);

  const completedCount = batchResults.filter(
    (result) => result.status === "Completed",
  ).length;

  const failedCount = batchResults.filter(
    (result) => result.status === "Failed",
  ).length;

  const isBusy =
    isLoadingCollections ||
    isShufflingBatch ||
    isLoadingControlEditor ||
    isSavingControlEditor;

  function clearMessages() {
    setErrorMessage("");
    setSuccessMessage("");
  }

  function clearResults() {
    setBatchResults([]);
    setBatchProgress("");
  }

  function toggleCollectionSelection(collectionId: string) {
    setSelectedCollectionIds((currentIds) =>
      currentIds.includes(collectionId)
        ? currentIds.filter((id) => id !== collectionId)
        : [...currentIds, collectionId],
    );

    clearResults();
    clearMessages();
  }

  function selectAllVisible() {
    const eligibleIds = visibleCollections
      .filter((collection) => collection.productsCount >= 2)
      .map((collection) => collection.id);

    setSelectedCollectionIds((currentIds) => {
      const nextIds = new Set(currentIds);

      for (const collectionId of eligibleIds) {
        nextIds.add(collectionId);
      }

      return [...nextIds];
    });

    clearResults();
    clearMessages();
  }

  function deselectAllVisible() {
    const visibleIdSet = new Set(
      visibleCollections.map((collection) => collection.id),
    );

    setSelectedCollectionIds((currentIds) =>
      currentIds.filter((collectionId) => !visibleIdSet.has(collectionId)),
    );

    clearResults();
    clearMessages();
  }

  function selectAllStarred() {
    const starredIds = collections
      .filter(
        (collection) => collection.isStarred && collection.productsCount >= 2,
      )
      .map((collection) => collection.id);

    setSelectedCollectionIds(starredIds);

    clearResults();
    clearMessages();
  }

  function clearSelection() {
    setSelectedCollectionIds([]);
    clearResults();
    clearMessages();
  }

  async function toggleStar(collection: CollectionSummary) {
    if (activeStarId) {
      return;
    }

    const nextIsStarred = !collection.isStarred;

    setActiveStarId(collection.id);

    clearMessages();

    setCollections((currentCollections) =>
      currentCollections.map((item) =>
        item.id === collection.id
          ? {
              ...item,
              isStarred: nextIsStarred,
            }
          : item,
      ),
    );

    try {
      await readResponse<{
        ok: true;
        collectionId: string;
        isStarred: boolean;
      }>(
        await fetch("/api/collection-rotation/star", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            collectionId: collection.id,
            collectionTitle: collection.title,
            collectionHandle: collection.handle,
            isStarred: nextIsStarred,
          }),
        }),
      );
    } catch (error) {
      setCollections((currentCollections) =>
        currentCollections.map((item) =>
          item.id === collection.id
            ? {
                ...item,
                isStarred: collection.isStarred,
              }
            : item,
        ),
      );

      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to update the collection star.",
      );
    } finally {
      setActiveStarId(null);
    }
  }

  async function openControlEditor(collection: CollectionSummary) {
    setIsLoadingControlEditor(true);

    clearMessages();

    try {
      const response = await fetch(
        `/api/collection-rotation/control?collectionId=${encodeURIComponent(
          collection.id,
        )}`,
        {
          method: "GET",
          cache: "no-store",
        },
      );

      const data = await readResponse<{
        ok: true;
        controlRevision: string;
        collection: {
          id: string;
          title: string;
          productCount: number;
        };
        controlledTopCount: number;
        assignments: ControlAssignment[];
        controlledBottomCount: number;
        bottomAssignments: ControlAssignment[];
        products: ControlProduct[];
      }>(response);

      setControlEditor({
        controlRevision: data.controlRevision,
        collectionId: data.collection.id,
        collectionTitle: data.collection.title,
        // A collection can shrink between campaigns. Existing slots must
        // remain editable even if there are fewer products today.
        positionLimit: Math.max(
          data.collection.productCount,
          data.controlledTopCount + data.controlledBottomCount,
        ),
        controlledTopCount: data.controlledTopCount,
        assignments: data.assignments,
        controlledBottomCount: data.controlledBottomCount,
        bottomAssignments: data.bottomAssignments,
        products: data.products,
      });

      setSelectedControlSlot(
        data.controlledTopCount > 0
          ? { zone: "TOP", position: 1 }
          : data.controlledBottomCount > 0
            ? {
                zone: "BOTTOM",
                position: 1,
              }
            : null,
      );

      setProductSearch("");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to load controlled positions.",
      );
    } finally {
      setIsLoadingControlEditor(false);
    }
  }

  async function openHistory(collection: CollectionSummary) {
    setIsLoadingHistory(true);
    setExpandedHistoryRunId(null);
    clearMessages();

    try {
      const response = await fetch(
        `/api/collection-rotation/history?collectionId=${encodeURIComponent(
          collection.id,
        )}`,
        {
          method: "GET",
          cache: "no-store",
        },
      );

      const data = await readResponse<{
        ok: true;
        collection: { id: string; title: string };
        runs: HistoryRun[];
      }>(response);

      setHistoryModal({
        collectionId: data.collection.id,
        collectionTitle: data.collection.title,
        runs: data.runs,
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to load rotation history.",
      );
    } finally {
      setIsLoadingHistory(false);
    }
  }

  function historyStatusClass(status: string) {
    if (status === "Completed") return "rotation-status-success";
    if (status === "Failed") return "rotation-status-failed";
    if (status === "Running") return "rotation-status-progress";
    return "";
  }

  // Field names differ (controlledTopCount/assignments vs.
  // controlledBottomCount/bottomAssignments) rather than a single indexed
  // record, so ControlEditor stays a flat, easily-serialized shape matching
  // the API's request/response bodies - these two small helpers translate
  // "which zone" into "which field" everywhere below.
  function countField(
    zone: ControlZone,
  ): "controlledTopCount" | "controlledBottomCount" {
    return zone === "TOP" ? "controlledTopCount" : "controlledBottomCount";
  }

  function assignmentsField(
    zone: ControlZone,
  ): "assignments" | "bottomAssignments" {
    return zone === "TOP" ? "assignments" : "bottomAssignments";
  }

  function updateControlledCount(zone: ControlZone, nextCount: number) {
    setControlEditor((currentEditor) => {
      if (!currentEditor) {
        return currentEditor;
      }

      const otherZoneCount =
        zone === "TOP"
          ? currentEditor.controlledBottomCount
          : currentEditor.controlledTopCount;

      const normalizedCount = Math.min(
        Math.max(Math.floor(nextCount || 0), 0),
        Math.max(currentEditor.positionLimit - otherZoneCount, 0),
      );

      return {
        ...currentEditor,
        [countField(zone)]: normalizedCount,
      };
    });

    setSelectedControlSlot((currentSlot) => {
      if (currentSlot?.zone !== zone) {
        return currentSlot;
      }

      if (currentSlot.position > nextCount) {
        return nextCount > 0 ? { zone, position: 1 } : null;
      }

      return currentSlot;
    });
  }

  function assignProductToPosition(productId: string) {
    if (!controlEditor || !selectedControlSlot || isSavingControlEditor || wouldDropPins) {
      return;
    }

    const { zone, position } = selectedControlSlot;

    setControlEditor((currentEditor) => {
      if (!currentEditor) {
        return currentEditor;
      }

      const field = assignmentsField(zone);

      const withoutCurrentPosition = currentEditor[field].filter(
        (assignment) => assignment.position !== position,
      );

      return {
        ...currentEditor,
        [field]: [
          ...withoutCurrentPosition,
          {
            position,
            productId,
          },
        ].sort((first, second) => first.position - second.position),
      };
    });
  }

  function removePositionAssignment(zone: ControlZone, position: number) {
    setControlEditor((currentEditor) => {
      if (!currentEditor) {
        return currentEditor;
      }

      const field = assignmentsField(zone);

      return {
        ...currentEditor,
        [field]: currentEditor[field].filter(
          (assignment) => assignment.position !== position,
        ),
      };
    });
  }

  function moveAssignment(
    zone: ControlZone,
    position: number,
    direction: -1 | 1,
  ) {
    if (!controlEditor) {
      return;
    }

    const targetPosition = position + direction;

    const zoneCount =
      zone === "TOP"
        ? controlEditor.controlledTopCount
        : controlEditor.controlledBottomCount;

    if (targetPosition < 1 || targetPosition > zoneCount) {
      return;
    }

    const field = assignmentsField(zone);

    setControlEditor((currentEditor) => {
      if (!currentEditor) {
        return currentEditor;
      }

      const sourceAssignment = currentEditor[field].find(
        (assignment) => assignment.position === position,
      );

      if (!sourceAssignment) {
        return currentEditor;
      }

      const targetAssignment = currentEditor[field].find(
        (assignment) => assignment.position === targetPosition,
      );

      return {
        ...currentEditor,
        [field]: currentEditor[field].map((assignment) => {
          if (assignment.position === position) {
            return {
              ...assignment,
              position: targetPosition,
            };
          }

          if (targetAssignment && assignment.position === targetPosition) {
            return {
              ...assignment,
              position,
            };
          }

          return assignment;
        }),
      };
    });

    setSelectedControlSlot({
      zone,
      position: targetPosition,
    });
  }

  async function saveControlEditor() {
    if (!controlEditor || wouldDropPins || isSavingControlEditor) {
      return;
    }

    setIsSavingControlEditor(true);

    clearMessages();

    try {
      const response = await fetch("/api/collection-rotation/control", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          controlRevision: controlEditor.controlRevision,
          collectionId: controlEditor.collectionId,
          controlledTopCount: controlEditor.controlledTopCount,
          assignments: controlEditor.assignments,
          controlledBottomCount: controlEditor.controlledBottomCount,
          bottomAssignments: controlEditor.bottomAssignments,
        }),
      });

      const data = await readResponse<{
        ok: true;
        controlledTopCount: number;
        controlledAssignedCount: number;
        controlledBottomCount: number;
        controlledBottomAssignedCount: number;
      }>(response);

      const summaryParts = [
        `top ${data.controlledTopCount} (${data.controlledAssignedCount} assigned)`,
      ];

      if (data.controlledBottomCount > 0) {
        summaryParts.push(
          `bottom ${data.controlledBottomCount} (${data.controlledBottomAssignedCount} assigned)`,
        );
      }

      setSuccessMessage(
        `${controlEditor.collectionTitle}: ${summaryParts.join(", ")} position${
          data.controlledTopCount + data.controlledBottomCount === 1 ? "" : "s"
        } saved.`,
      );

      updatePreviewSeed(controlEditor.collectionId, null);
      setControlEditor(null);
      setSelectedControlSlot(null);

      await loadCollections();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to save controlled positions.",
      );
    } finally {
      setIsSavingControlEditor(false);
    }
  }

  async function shuffleSelected() {
    if (selectedCollections.length === 0) {
      return;
    }

    const confirmed = window.confirm(
      `Shuffle ${selectedCollections.length} selected collection${
        selectedCollections.length === 1 ? "" : "s"
      }?\n\nAvailable products keep their fixed positions when there is room. Other pins stay saved for later. Each collection’s strategy determines the remaining order.`,
    );

    if (!confirmed) {
      return;
    }

    // Consume any seed left over from a just-built preview exactly once, so
    // it can only ever apply to the specific collection it was previewed
    // for, and a later shuffle click starts fresh instead of silently
    // reusing it.
    const consumedPreviewSeed = previewSeed;
    setPreviewSeed(null);

    clearMessages();
    clearResults();
    setIsShufflingBatch(true);

    const initialResults = selectedCollections.map(
      (collection): BatchResult => ({
        collectionId: collection.id,
        collectionTitle: collection.title,
        status: "Waiting",
        message: null,
      }),
    );

    setBatchResults(initialResults);

    for (let index = 0; index < selectedCollections.length; index += 1) {
      const collection = selectedCollections[index];

      setBatchProgress(
        `Shuffling ${index + 1} of ${
          selectedCollections.length
        }: ${collection.title}`,
      );

      setBatchResults((currentResults) =>
        currentResults.map((result) =>
          result.collectionId === collection.id
            ? {
                ...result,
                status: "Shuffling",
                message: null,
              }
            : result,
        ),
      );

      try {
        const response = await fetch("/api/collection-rotation/shuffle", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            collectionId: collection.id,
            triggerType: "Batch",
            ...(consumedPreviewSeed &&
            consumedPreviewSeed.collectionId === collection.id
              ? {
                  seed: consumedPreviewSeed.seed,
                }
              : {}),
          }),
        });

        const data = await readResponse<{
          ok: true;
          result: {
            movesCount: number;
            controlledTopCount: number;
            controlledAssignedCount: number;
            controlledBottomCount: number;
            controlledBottomAssignedCount: number;
          };
        }>(response);

        const controlMessageParts = [
          ...(data.result.controlledTopCount > 0
            ? [
                `top ${data.result.controlledTopCount} controlled (${data.result.controlledAssignedCount} assigned)`,
              ]
            : []),
          ...(data.result.controlledBottomCount > 0
            ? [
                `bottom ${data.result.controlledBottomCount} controlled (${data.result.controlledBottomAssignedCount} assigned)`,
              ]
            : []),
        ];

        const controlMessage =
          controlMessageParts.length > 0
            ? ` ${controlMessageParts.join("; ")}.`
            : "";

        setBatchResults((currentResults) =>
          currentResults.map((result) =>
            result.collectionId === collection.id
              ? {
                  ...result,
                  status: "Completed",
                  message: `${data.result.movesCount} product moves applied.${controlMessage}`,
                }
              : result,
          ),
        );
      } catch (error) {
        setBatchResults((currentResults) =>
          currentResults.map((result) =>
            result.collectionId === collection.id
              ? {
                  ...result,
                  status: "Failed",
                  message:
                    error instanceof Error
                      ? error.message
                      : "The shuffle failed.",
                }
              : result,
          ),
        );
      }
    }

    setBatchProgress("");
    setIsShufflingBatch(false);

    await loadCollections();
  }

  async function undoShuffle(collection: CollectionSummary) {
    if (!collection.canUndo || activeUndoId) {
      return;
    }

    const confirmed = window.confirm(
      `Undo the latest shuffle for "${collection.title}"?`,
    );

    if (!confirmed) {
      return;
    }

    setActiveUndoId(collection.id);

    clearMessages();

    try {
      const response = await fetch("/api/collection-rotation/undo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          collectionId: collection.id,
        }),
      });

      const data = await readResponse<{
        ok: true;
        result: {
          movesCount: number;
        };
      }>(response);

      setSuccessMessage(
        `${collection.title} was restored. Shopify applied ${data.result.movesCount} product moves.`,
      );

      clearResults();
      await loadCollections();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "The undo operation failed.",
      );
    } finally {
      setActiveUndoId(null);
    }
  }

  function renderControlPositionPanel(
    zone: ControlZone,
    title: string,
    helpText: string,
    count: number,
    assignments: ControlAssignment[],
  ) {
    if (!controlEditor) {
      return null;
    }

    const assignmentsByPosition = new Map(assignments.map((item) => [item.position, item]));
    const missingAt = (position: number) => {
      const pin = assignmentsByPosition.get(position);
      return pin && (controlProductsById.get(pin.productId)?.availability ?? "MISSING") === "MISSING";
    };
    // Keep a pin visible even when the count field is temporarily empty.
    const visiblePositions = Math.max(count, lastAssignedPosition(assignments));

    return (
      <div className="rotation-position-panel">
        <h4 className="rotation-control-panel-title">{title}</h4>

        <p className="rotation-control-panel-subtitle">{helpText}</p>

        {visiblePositions === 0 ? (
          <div className="rotation-control-empty">
            Increase the number of {title.toLowerCase()} to pin a product here.
          </div>
        ) : (
          <div className="rotation-position-list">
            {Array.from({ length: visiblePositions }, (_, index) => index + 1).map(
              (position) => {
                const assignment = assignmentsByPosition.get(position);
                const product = assignment && controlProductsById.get(assignment.productId);
                const availability = product?.availability ?? "MISSING";
                const topPosition = eligibleProductCount - position + 1;
                const overlappingTopPin = zone === "BOTTOM" && controlEditor.assignments.some(
                  (item) => item.position === topPosition && item.position <= controlEditor.controlledTopCount &&
                    controlProductsById.get(item.productId)?.availability === "AVAILABLE",
                );
                const skipped = availability !== "AVAILABLE" ? availability
                  : position > eligibleProductCount || overlappingTopPin ? "OUT_OF_RANGE" : null;
                const name = product?.title || assignment?.productId;
                const location = `${zone.toLowerCase()} position ${position}`;

                const isActive =
                  selectedControlSlot?.zone === zone &&
                  selectedControlSlot?.position === position;

                return (
                  <div
                    key={`${zone}-${position}`}
                    className={`rotation-position-slot ${
                      isActive ? "rotation-position-slot-active" : ""
                    }`}
                  >
                    <button
                      type="button"
                      className="cr-choose-position"
                      aria-pressed={isActive}
                      disabled={isSavingControlEditor || position > count}
                      onClick={() => setSelectedControlSlot({ zone, position })}
                    >
                      <span className="rotation-position-number">{position}</span>
                      {assignment ? (
                        <>
                          {product?.imageUrl ? (
                            <img
                              src={product.imageUrl}
                              alt=""
                              className="rotation-position-image"
                            />
                          ) : (
                            <span className="rotation-position-image rotation-position-image-empty">
                              No image
                            </span>
                          )}
                          <span className="rotation-position-product">
                            {name}
                            {skipped && (
                              <small className="cr-pin-status">
                                Skipped · {skippedPinLabels[skipped]}
                              </small>
                            )}
                          </span>
                        </>
                      ) : (
                        <span className="rotation-position-random">Use strategy</span>
                      )}
                    </button>
                    {assignment && (
                      <span className="rotation-position-buttons">
                        {([-1, 1] as const).map((direction) => (
                          <button
                            key={direction}
                            type="button"
                            aria-label={`Move ${name} ${direction < 0 ? "up" : "down"}`}
                            disabled={isSavingControlEditor || availability === "MISSING" ||
                              position + direction < 1 || position + direction > count ||
                              missingAt(position + direction)}
                            onClick={() => moveAssignment(zone, position, direction)}
                          >
                            {direction < 0 ? "↑" : "↓"}
                          </button>
                        ))}
                        <button
                          type="button"
                          aria-label={`Unpin ${name} from ${location}`}
                          title="Remove this pin"
                          disabled={isSavingControlEditor}
                          onClick={() => removePositionAssignment(zone, position)}
                        >
                          ×
                        </button>
                      </span>
                    )}
                  </div>
                );
              },
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rotation-workspace">
      <header className="page-header cr-command-header">
        <div>
          <h1 className="page-title">Collection rotation</h1>
          <p className="page-description">Preview the order of one collection, or select several to rotate them together.</p>
        </div>
        <button
          className="button button-primary"
          onClick={() => setWorkspace("automation")}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
          Schedule & automation
        </button>
      </header>
      <RotationDrawer
        open={workspace === "automation"}
        title="Schedule & automation"
        onClose={() => setWorkspace("")}
      >
        {workspace === "automation" && (
          <CollectionAutomationPanel
            onCollectionsChanged={() => {
              void loadCollections();
            }}
          />
        )}
      </RotationDrawer>
      <RotationDrawer
        open={workspace === "strategy"}
        title="Strategy & product preview"
        onClose={() => {
          setWorkspace("");
          void loadCollections();
        }}
      >
        {workspace === "strategy" && (
          <CollectionStrategyPanel
            collections={collections}
            requestedCollectionId={editingCollectionId}
            onPreviewSeedChange={updatePreviewSeed}
          />
        )}
      </RotationDrawer>
      <RotationDrawer
        open={workspace === "bulk"}
        title="Set the same strategy"
        onClose={() => setWorkspace("")}
      >
        {workspace === "bulk" && (
          <BulkStrategyEditor
            targets={bulkTargets}
            onApplied={() => {
              setPreviewSeed(null);
              void loadCollections();
            }}
          />
        )}
      </RotationDrawer>
      <section className="cr-library" aria-label="Collection library">
        <div className="cr-summary-strip">
          <span><strong>{isLoadingCollections ? "—" : collections.length}</strong> collections</span>
          <span><i className="cr-dot" /><strong>{collections.filter(c => c.isEnabled).length}</strong> automatic</span>
          <span><strong>{collections.filter(c => c.isStarred).length}</strong> starred</span>
          <button
            type="button"
            className="rotation-text-button"
            onClick={() => void loadCollections()}
            disabled={isBusy}
          >
            {isLoadingCollections ? "Loading…" : "Refresh collections"}
          </button>
        </div>
        {errorMessage ? (
          <p className="rotation-alert rotation-alert-error">{errorMessage}</p>
        ) : null}

        {successMessage ? (
          <p className="rotation-alert rotation-alert-success">
            {successMessage}
          </p>
        ) : null}

        {batchProgress ? (
          <p className="rotation-alert rotation-alert-progress">
            {batchProgress}
          </p>
        ) : null}

        <div className="rotation-toolbar">
          <div className="rotation-search-field">
            <label className="form-label" htmlFor="collection-search">
              Search collections
            </label>

            <input
              id="collection-search"
              type="search"
              className="form-input"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Search by title or handle"
            />
          </div>

          <div>
            <label className="form-label" htmlFor="collection-filter">
              Show
            </label>

            <select
              id="collection-filter"
              className="form-select"
              value={filterMode}
              onChange={(event) =>
                setFilterMode(event.target.value as FilterMode)
              }
            >
              <option value="all">All collections</option>

              <option value="starred">Starred only</option>
            </select>
          </div>

          <div>
            <label className="form-label" htmlFor="collection-sort">
              Sort by
            </label>

            <select
              id="collection-sort"
              className="form-select"
              value={sortMode}
              onChange={(event) => setSortMode(event.target.value as SortMode)}
            >
              <option value="count-desc">Most products</option>

              <option value="count-asc">Fewest products</option>

              <option value="alphabetical">Alphabetical</option>

              <option value="recent">Recently shuffled</option>
            </select>
          </div>
        </div>

        <div className="rotation-selection-bar">
          <div>
            <p className="rotation-selection-title">
              {selectedCollectionIds.length} selected
            </p>

            <p className="rotation-selection-help">
              {visibleCollections.length} collection
              {visibleCollections.length === 1 ? "" : "s"} visible
            </p>
          </div>

          <div className="rotation-selection-actions">
            <button
              type="button"
              className="rotation-text-button"
              onClick={
                allVisibleEligibleSelected
                  ? deselectAllVisible
                  : selectAllVisible
              }
              disabled={isBusy}
            >
              {allVisibleEligibleSelected
                ? "Deselect visible"
                : "Select visible"}
            </button>

            <button
              type="button"
              className="rotation-text-button"
              onClick={selectAllStarred}
              disabled={isBusy}
            >
              Select all starred
            </button>

            <button
              type="button"
              className="rotation-text-button"
              onClick={clearSelection}
              disabled={isBusy}
            >
              Clear selection
            </button>
          </div>
        </div>

        <div className="cr-collection-grid">
          {visibleCollections.length === 0 && (
            <div className="cr-library-empty" role="status">
              <span aria-hidden="true">▦</span>
              <h3>
                {isLoadingCollections
                  ? "Loading your collections…"
                  : errorMessage
                    ? "We couldn’t load your collections"
                    : "No matching collections"}
              </h3>
              <p>
                {errorMessage
                  ? "Refresh to try again. Your saved settings are unchanged."
                  : "Search by a different name or show all collections."}
              </p>
            </div>
          )}
          {visibleCollections.map((collection) => {
            const selected = selectedIdSet.has(collection.id);
            const pinned =
              collection.controlledTopCount + collection.controlledBottomCount;
            return (
              <article
                key={collection.id}
                className={
                  "cr-collection-card " + (selected ? "is-selected" : "")
                }
              >
                <div className="cr-card-top">
                  <label>
                    <input
                      type="checkbox"
                      aria-label={"Select " + collection.title}
                      checked={selected}
                      onChange={() => toggleCollectionSelection(collection.id)}
                      disabled={isBusy || collection.productsCount < 2}
                    />
                    <span>{collection.productsCount} {collection.productsCount === 1 ? "product" : "products"}</span>
                  </label>
                  <button
                    className="cr-favorite"
                    aria-label={
                      (collection.isStarred ? "Unstar " : "Star ") +
                      collection.title
                    }
                    aria-pressed={collection.isStarred}
                    onClick={() => void toggleStar(collection)}
                  >
                    {collection.isStarred ? "★" : "☆"}
                  </button>
                </div>
                <h3>{collection.title}</h3>
                <p className="cr-handle">/{collection.handle}</p>
                <div className="cr-card-facts">
                  <span className={collection.isEnabled ? "cr-auto-on" : ""}>
                    {collection.isEnabled ? "● Automatic" : "○ Manual rotation"}
                  </span>
                  <span>
                    {collection.sortOrder.replaceAll("_", " ").toLowerCase()}{" "}
                    sort
                  </span>
                </div>
                <button
                  className="cr-strategy-link"
                  disabled={isBusy}
                  onClick={() => {
                    setEditingCollectionId(collection.id);
                    setWorkspace("strategy");
                  }}
                >
                  <span>
                    <small>Ranking strategy</small>
                    <strong>{strategyLabel(collection.strategy)}</strong>
                  </span>
                  <span aria-hidden="true">›</span>
                </button>
                <button
                  className="cr-position-link"
                  disabled={isBusy}
                  onClick={() => void openControlEditor(collection)}
                >
                  <span>
                    <strong>Fixed positions</strong>
                    <small>
                      {pinned
                        ? collection.controlledAssignedCount +
                          "/" +
                          collection.controlledTopCount +
                          " top · " +
                          collection.controlledBottomAssignedCount +
                          "/" +
                          collection.controlledBottomCount +
                          " bottom assigned"
                        : "No products pinned"}
                    </small>
                  </span>
                  <span aria-hidden="true">›</span>
                </button>
                <div className="cr-last-run">
                  <span>{collection.lastStatus || "No rotations yet"}</span>
                  <time>{formatDate(collection.lastShuffledAt)}</time>
                </div>
                {collection.lastError && (
                  <p className="cr-card-error">{collection.lastError}</p>
                )}
                {collection.productsCount < 2 && (
                  <p className="cr-card-note">
                    At least two products are needed to rotate.
                  </p>
                )}
                <footer>
                  <button
                    className="cr-card-primary"
                    disabled={isBusy}
                    onClick={() => {
                      setEditingCollectionId(collection.id);
                      setWorkspace("strategy");
                    }}
                  >
                    Edit & preview
                  </button>
                  <button
                    disabled={isBusy}
                    onClick={() => void openHistory(collection)}
                  >
                    History
                  </button>
                  <button
                    disabled={!collection.canUndo || isBusy}
                    onClick={() => void undoShuffle(collection)}
                  >
                    Undo
                  </button>
                </footer>
              </article>
            );
          })}
        </div>

        <div
          className={
            "action-row cr-apply-bar " +
            (selectedCollectionIds.length ? "has-selection" : "")
          }
        >
          <div>
            <strong>{selectedCollectionIds.length} {selectedCollectionIds.length === 1 ? "collection" : "collections"} selected</strong>
            <p>
              {selectedCollectionIds.length
                ? selectedCollectionIds.length > 1
                  ? "Use each collection’s strategy or set one for all."
                  : "Uses the saved strategy and fixed positions."
                : "Select collection cards to rotate them using their saved strategies."}
            </p>
          </div>
          {selectedCollectionIds.length > 1 ? (
            <button
              type="button"
              className="button button-secondary"
              disabled={isBusy}
              onClick={() => {
                setBulkTargets(
                  collections.filter((c) => selectedIdSet.has(c.id)),
                );
                setWorkspace("bulk");
              }}
            >
              Set same strategy
            </button>
          ) : null}
          <button
            type="button"
            className="button button-primary"
            onClick={() => void shuffleSelected()}
            disabled={isBusy || selectedCollectionIds.length === 0}
          >
            {isShufflingBatch
              ? "Shuffling Collections..."
              : `Rotate with saved ${selectedCollectionIds.length === 1 ? "strategy" : "strategies"} (${selectedCollectionIds.length})`}
          </button>
        </div>
      </section>

      {batchResults.length > 0 ? (
        <section className="card card-padded">
          <div className="rotation-section-heading">
            <div>
              <p className="page-header-eyebrow">Shuffle results</p>

              <h3 className="rotation-preview-title">Batch status</h3>
            </div>

            <div className="rotation-preview-count">
              {completedCount} completed
            </div>
          </div>

          <div className="rotation-batch-summary">
            <div>
              <span>Selected</span>
              <strong>{batchResults.length}</strong>
            </div>

            <div>
              <span>Completed</span>
              <strong>{completedCount}</strong>
            </div>

            <div>
              <span>Failed</span>
              <strong>{failedCount}</strong>
            </div>
          </div>

          <div className="rotation-preview-list">
            {batchResults.map((result) => (
              <article
                key={result.collectionId}
                className="rotation-preview-card"
              >
                <div className="rotation-preview-card-header">
                  <div>
                    <h4 className="rotation-preview-card-title">
                      {result.collectionTitle}
                    </h4>

                    {result.message ? (
                      <p className="rotation-preview-card-meta">
                        {result.message}
                      </p>
                    ) : null}
                  </div>

                  <span className="rotation-status-pill">{result.status}</span>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}
      {controlEditor ? (
        <div
          className="rotation-control-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (!isSavingControlEditor && event.target === event.currentTarget) {
              setControlEditor(null);
            }
          }}
        >
          <section
            className="rotation-control-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="control-editor-title"
          >
            <div className="rotation-control-modal-header">
              <div>
                <p className="page-header-eyebrow">Fixed product positions</p>

                <h3
                  id="control-editor-title"
                  className="rotation-control-modal-title"
                >
                  {controlEditor.collectionTitle}
                </h3>

                <p className="card-description">
                  {eligibleProductCount} eligible now. Unavailable pins stay saved and resume when eligible.
                  Remove expired promotions with × or select a replacement.
                </p>
              </div>

              <button
                type="button"
                className="rotation-modal-close"
                onClick={() => setControlEditor(null)}
                disabled={isSavingControlEditor}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div className="cr-position-counts">
              <div className="rotation-control-count-row">
                <label className="form-label" htmlFor="controlled-top-count">
                  Top positions
                </label>

                <input
                  id="controlled-top-count"
                  type="number"
                  min={0}
                  max={
                    controlEditor.positionLimit -
                    controlEditor.controlledBottomCount
                  }
                  disabled={isSavingControlEditor}
                  className="form-input rotation-control-count-input"
                  value={controlEditor.controlledTopCount}
                  onChange={(event) =>
                    updateControlledCount("TOP", Number(event.target.value))
                  }
                />
              </div>
              <div className="rotation-control-count-row">
                <label className="form-label" htmlFor="controlled-bottom-count">
                  Bottom positions
                </label>

                <input
                  id="controlled-bottom-count"
                  type="number"
                  min={0}
                  max={
                    controlEditor.positionLimit -
                    controlEditor.controlledTopCount
                  }
                  disabled={isSavingControlEditor}
                  className="form-input rotation-control-count-input"
                  value={controlEditor.controlledBottomCount}
                  onChange={(event) =>
                    updateControlledCount("BOTTOM", Number(event.target.value))
                  }
                />
              </div>
            </div>

            <div className="rotation-control-editor-grid">
              <div className="rotation-position-panel-group">
                {renderControlPositionPanel(
                  "TOP",
                  "Top positions",
                  "Position 1 is the first eligible product.",
                  controlEditor.controlledTopCount,
                  controlEditor.assignments,
                )}

                {renderControlPositionPanel(
                  "BOTTOM",
                  "Bottom positions",
                  "Position 1 is the last eligible product, before unavailable items.",
                  controlEditor.controlledBottomCount,
                  controlEditor.bottomAssignments,
                )}
              </div>

              <div className="rotation-product-picker-panel">
                <h4 className="rotation-control-panel-title">Product picker</h4>

                {selectedControlSlot ? (
                  <>
                    <p className="rotation-picker-position-label">
                      Selecting product for{" "}
                      {selectedControlSlot.zone === "TOP" ? "top" : "bottom"}{" "}
                      position <strong>{selectedControlSlot.position}</strong>
                    </p>

                    <input
                      type="search"
                      className="form-input"
                      value={productSearch}
                      onChange={(event) => setProductSearch(event.target.value)}
                      aria-label="Search products in this collection"
                      placeholder="Search products in this collection"
                    />

                    <div className="rotation-product-picker-list">
                      {!filteredControlProducts.length && (
                        <p className="rotation-control-empty">No matching products to assign.</p>
                      )}
                      {filteredControlProducts.map((product) => (
                        <button
                          key={product.id}
                          type="button"
                          className="rotation-product-picker-row"
                          disabled={isSavingControlEditor || Boolean(wouldDropPins)}
                          onClick={() => assignProductToPosition(product.id)}
                        >
                          {product.imageUrl ? (
                            <img
                              src={product.imageUrl}
                              alt=""
                              className="rotation-picker-image"
                            />
                          ) : (
                            <div className="rotation-picker-image rotation-position-image-empty">
                              No image
                            </div>
                          )}

                          <span>
                            <strong>{product.title}</strong>

                            <small>{product.handle}</small>
                            {product.availability !== "AVAILABLE" && (
                              <small className="cr-pin-status">
                                {skippedPinLabels[product.availability]} · Skipped until eligible
                              </small>
                            )}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="rotation-control-empty">
                    Select a top or bottom position first.
                  </div>
                )}
              </div>
            </div>

            <div className="rotation-control-modal-footer">
              {(errorMessage || wouldDropPins) && (
                <p role="alert" className="cr-pin-notice">
                  {errorMessage || "A pin falls outside the new count. Restore the count or remove the pin before saving."}
                </p>
              )}
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setControlEditor(null)}
                disabled={isSavingControlEditor}
              >
                Cancel
              </button>

              <button
                type="button"
                className="button button-primary"
                onClick={() => void saveControlEditor()}
                disabled={isSavingControlEditor || Boolean(wouldDropPins)}
              >
                {isSavingControlEditor ? "Saving..." : "Save fixed positions"}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {historyModal ? (
        <div
          className="rotation-control-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setHistoryModal(null);
            }
          }}
        >
          <section
            className="rotation-control-modal rotation-history-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="history-modal-title"
          >
            <div className="rotation-control-modal-header">
              <div>
                <p className="page-header-eyebrow">Recent rotations</p>

                <h3
                  id="history-modal-title"
                  className="rotation-control-modal-title"
                >
                  {historyModal.collectionTitle}
                </h3>

                <p className="card-description">
                  {historyModal.runs.length > 0
                    ? `The last ${historyModal.runs.length} shuffle${historyModal.runs.length === 1 ? "" : "s"} for this collection, most recent first.`
                    : "No rotations recorded yet for this collection."}
                </p>
              </div>

              <button
                type="button"
                className="rotation-modal-close"
                onClick={() => setHistoryModal(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div className="rotation-history-list">
              {isLoadingHistory ? (
                <p className="rotation-history-empty">
                  Loading rotation history...
                </p>
              ) : historyModal.runs.length === 0 ? (
                <p className="rotation-history-empty">
                  Once this collection has shuffled - manually or on schedule -
                  its recent runs will show up here.
                </p>
              ) : (
                historyModal.runs.map((run) => {
                  const isExpanded = expandedHistoryRunId === run.id;

                  return (
                    <div key={run.id} className="rotation-history-row">
                      <button
                        type="button"
                        className="rotation-history-row-summary"
                        onClick={() =>
                          setExpandedHistoryRunId((current) =>
                            current === run.id ? null : run.id,
                          )
                        }
                      >
                        <span className="rotation-score-toggle">
                          {isExpanded ? "▾" : "▸"}
                        </span>

                        <span className="rotation-history-row-main">
                          <span className="rotation-history-row-date">
                            {formatDate(run.startedAt)}
                          </span>

                          <span className="rotation-history-row-meta">
                            {run.triggerType}
                            {run.movesCount !== null
                              ? ` · ${run.movesCount} product${run.movesCount === 1 ? "" : "s"} moved`
                              : ""}
                            {run.undoneAt ? " · Undone since" : ""}
                          </span>
                        </span>

                        <span
                          className={`rotation-status-pill ${historyStatusClass(run.status)}`}
                        >
                          {run.status}
                        </span>
                      </button>

                      {isExpanded ? (
                        <div className="rotation-history-detail">
                          {run.errorMessage ? (
                            <p className="rotation-alert rotation-alert-error">
                              {run.errorMessage}
                            </p>
                          ) : null}

                          <div className="rotation-history-columns">
                            <div>
                              <h5>Before</h5>
                              <ol>
                                {run.topBefore.map((product, index) => (
                                  <li key={`${run.id}-before-${index}`}>
                                    {product.title ??
                                      "Product no longer in this collection"}
                                  </li>
                                ))}
                              </ol>
                            </div>

                            <div>
                              <h5>After</h5>
                              <ol>
                                {run.topAfter.map((product, index) => (
                                  <li key={`${run.id}-after-${index}`}>
                                    {product.title ??
                                      "Product no longer in this collection"}
                                  </li>
                                ))}
                              </ol>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
