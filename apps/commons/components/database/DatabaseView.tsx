"use client";

import { Filter, ListFilter, Plus, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";

import { DATABASE_LIMITS, type DatabaseFilter, type DatabaseInfo, type DatabaseRow, type DatabaseSort, type DatabaseViewDef, type PropertyDef, type PropertyValue } from "@repo/validators/database";
import type { PageMeta } from "@repo/validators/page";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { Button } from "@/components/ui/Button";
import { useDatabase, useDatabaseActions, useDatabasePickers, useDatabaseRows } from "@/hooks/useDatabase";
import { useDebounced } from "@/hooks/useDebounced";
import { GROUPABLE_TYPES } from "@/lib/pages/database/values";
import { EMPTY_COPY, ERROR_COPY } from "@/lib/pages/labels";
import { MAX_ROWS } from "@/lib/pages/limits";

import { BoardView } from "./BoardView";
import { FilterBar, filterFor } from "./FilterBar";
import { AddPropertyDialog } from "./PropertyMenu";
import { SortMenu } from "./SortMenu";
import { TableView } from "./TableView";
import { ViewTabs } from "./ViewTabs";
import { compactFieldClasses, databaseError, pickView, rememberView, rememberedView, toolbarButtonClasses } from "./databaseUI";

// A database page's body (knowledge FRD, F11, FR-44 to FR-51): the shared
// view tabs, a toolbar (filters, sorts, layout, + New) and the table or
// board, at the full content width. Filters and sorts run on the server;
// editors' changes are saved to the view for everyone, readers' stay in
// their tab. The last view each person opened is remembered on their device.
// Live: database.changed refetches the schema, views and rows in every other
// tab (lib/live/rules.ts); a row's content is edited on its own page.
export type DatabaseViewProps = { page: PageMeta };

type Draft = { viewId: string; filters: DatabaseFilter[]; sorts: DatabaseSort[] };
type Panel = "filter" | "sort" | "layout";

const sameQuery = (a: Pick<Draft, "filters" | "sorts">, b: Pick<Draft, "filters" | "sorts">) =>
  JSON.stringify(a.filters) === JSON.stringify(b.filters) && JSON.stringify(a.sorts) === JSON.stringify(b.sorts);

export function DatabaseView({ page }: DatabaseViewProps) {
  const info = useDatabase(page.id);
  if (info.data) return <DatabaseBody key={info.data.id} page={page} info={info.data} />;
  const code = info.error?.data?.code;
  return <div className="w-full min-w-0">
    {!info.error ? <LoadingState label="Loading database…" />
      : code === "NOT_FOUND" ? <EmptyState title="Database not found" description={ERROR_COPY.notFound} />
        : <ErrorState title="Could not load this database" description="Please try again in a moment." onRetry={() => void info.refetch()} retrying={info.isFetching} />}
  </div>;
}

function DatabaseBody({ page, info }: { page: PageMeta; info: DatabaseInfo }) {
  const actions = useDatabaseActions(info.id);
  const pickers = useDatabasePickers(info.workspaceId);
  const canEdit = info.canEdit;
  const [chosen, setChosen] = useState<string | null>(() => rememberedView(info.id));
  const view = pickView(info.views, chosen) ?? info.views[0]!;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [adding, setAdding] = useState(false);
  const [editTitleOf, setEditTitleOf] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // The view's filters and sorts as edited here, reset whenever the saved
  // view changes (another tab saved it, or another view was chosen).
  const savedKey = `${view.id}:${JSON.stringify(view.filters)}:${JSON.stringify(view.sorts)}`;
  const [draft, setDraft] = useState<Draft>({ viewId: view.id, filters: view.filters, sorts: view.sorts });
  const [draftFor, setDraftFor] = useState(savedKey);
  if (draftFor !== savedKey) {
    setDraftFor(savedKey);
    setDraft({ viewId: view.id, filters: view.filters, sorts: view.sorts });
  }
  const settled = useDebounced(draft, 400);
  const query = settled.viewId === view.id ? settled : draft;
  const change = (next: Partial<Omit<Draft, "viewId">>) => setDraft((current) => ({ ...current, ...next }));

  // Editors save what settled to the shared view (FR-50). Only a new settled
  // draft triggers a save, so a change from another tab is never overwritten.
  const { mutate: saveView } = actions.updateView;
  useEffect(() => {
    if (!canEdit || settled.viewId !== view.id || sameQuery(settled, view)) return;
    saveView({ viewId: settled.viewId, filters: settled.filters, sorts: settled.sorts });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  const rowsQuery = useDatabaseRows(info.id, view.id, { filters: query.filters, sorts: query.sorts });
  const rows: DatabaseRow[] = rowsQuery.data?.pages.flatMap((result) => result.rows) ?? [];
  const total = rowsQuery.data?.pages[0]?.total ?? 0;
  const sorted = draft.sorts.length > 0;
  const full = info.rowCount >= MAX_ROWS;

  const select = (viewId: string) => { setChosen(viewId); rememberView(info.id, viewId); };

  const commit = (row: DatabaseRow, property: PropertyDef, value: PropertyValue | null) => {
    actions.setCell.mutate({ rowId: row.id, propertyId: property.id, value });
  };

  const move = (row: DatabaseRow, direction: "up" | "down") => {
    const index = rows.findIndex((candidate) => candidate.id === row.id);
    const neighbour = rows[direction === "up" ? index - 1 : index + 1];
    if (!neighbour) return;
    actions.moveRow.mutate(
      direction === "up" ? { rowId: row.id, beforeId: neighbour.id } : { rowId: row.id, afterId: neighbour.id },
      { onSuccess: () => setAnnouncement(`Moved ${row.title.trim() || "Untitled"} ${direction}.`) },
    );
  };

  const addRow = (values?: Record<string, PropertyValue | null>) => {
    if (full) return;
    actions.addRow.mutate({ databaseId: info.id, ...(values ? { values } : {}) }, {
      onSuccess: (row) => {
        setAnnouncement("Row added.");
        if (view.type === "TABLE") setEditTitleOf(row.id);
      },
    });
  };

  const error = databaseError(
    actions.setCell.error ?? actions.addRow.error ?? actions.moveRow.error ?? actions.updateView.error ?? actions.trashRow.error,
    "That change didn't save. Please try again.",
  );
  const filtered = query.filters.length > 0;
  const rowWord = (count: number) => (count === 1 ? "row" : "rows");
  const countLabel = filtered
    ? `${total.toLocaleString("en-US")} of ${info.rowCount.toLocaleString("en-US")} ${rowWord(info.rowCount)}`
    : `${info.rowCount.toLocaleString("en-US")} ${rowWord(info.rowCount)}`;
  const readerNote = canEdit ? undefined : "Only you see these. Editors change the shared view.";
  const panelId = `database-${info.id}-view`;
  const toggle = (next: Panel) => setPanel(panel === next ? null : next);

  return <div className="flex w-full min-w-0 flex-col gap-3">
    <ViewTabs databaseId={info.id} views={info.views} selectedId={view.id} canEdit={canEdit} actions={actions} panelId={panelId} onSelect={select} />
    <div role="tabpanel" id={panelId} aria-labelledby={`view-tab-${view.id}`} className="flex min-w-0 flex-col gap-3">
      <div role="toolbar" aria-label={`${view.name} view`} className="flex flex-wrap items-center gap-1">
        <button type="button" aria-expanded={panel === "filter"} onClick={() => toggle("filter")} className={toolbarButtonClasses}>
          <Filter size={14} aria-hidden="true" /> Filter{draft.filters.length ? <span className="tabular-nums text-text-muted">{draft.filters.length}</span> : null}
        </button>
        <button type="button" aria-expanded={panel === "sort"} onClick={() => toggle("sort")} className={toolbarButtonClasses}>
          <ListFilter size={14} aria-hidden="true" /> Sort{draft.sorts.length ? <span className="tabular-nums text-text-muted">{draft.sorts.length}</span> : null}
        </button>
        <button type="button" aria-expanded={panel === "layout"} onClick={() => toggle("layout")} className={toolbarButtonClasses}>
          <SlidersHorizontal size={14} aria-hidden="true" /> {view.type === "BOARD" ? "Layout" : "Properties"}
        </button>
        <span className="ml-auto flex items-center gap-3">
          <span role="status" className="text-xs text-text-muted">{countLabel}</span>
          {canEdit ? <Button variant="primary" size="sm" disabled={full || actions.addRow.isPending} onClick={() => addRow()}>
            <Plus size={14} aria-hidden="true" /> New
          </Button> : null}
        </span>
      </div>
      {panel === "filter" ? <FilterBar schema={info.schema} filters={draft.filters} pickers={pickers} onChange={(filters) => change({ filters })} note={readerNote} /> : null}
      {panel === "sort" ? <SortMenu schema={info.schema} sorts={draft.sorts} onChange={(sorts) => change({ sorts })} note={readerNote} /> : null}
      {panel === "layout" ? <LayoutPanel info={info} view={view} canEdit={canEdit} onSave={(patch) => saveView({ viewId: view.id, ...patch })} onAddProperty={() => setAdding(true)} /> : null}
      {full && canEdit ? <p className="text-xs text-text-secondary">{ERROR_COPY.rowLimit}</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      {rowsQuery.error && !rowsQuery.data
        ? <ErrorState title="Could not load the rows" description={databaseError(rowsQuery.error, "Please try again in a moment.") ?? undefined} onRetry={() => void rowsQuery.refetch()} retrying={rowsQuery.isFetching} />
        : !rowsQuery.data ? <LoadingState label="Loading rows…" />
          : view.type === "BOARD"
            ? <BoardView workspaceId={page.workspaceId} info={info} view={view} rows={rows} canEdit={canEdit} actions={actions} pickers={pickers} onCommit={commit} onAdd={(values) => addRow(values)} onAddProperty={() => setAdding(true)} />
            : <>
              <TableView
                workspaceId={page.workspaceId}
                info={info}
                view={view}
                rows={rows}
                canEdit={canEdit}
                sorted={sorted}
                actions={actions}
                pickers={pickers}
                onCommit={commit}
                onMove={move}
                onSort={(propertyId, direction) => change({ sorts: [{ propertyId, direction }, ...draft.sorts.filter((sort) => sort.propertyId !== propertyId)].slice(0, DATABASE_LIMITS.sorts) })}
                onFilter={(propertyId) => {
                  const property = info.schema.properties.find((candidate) => candidate.id === propertyId);
                  if (property && draft.filters.length < DATABASE_LIMITS.filters) change({ filters: [...draft.filters, filterFor(property)] });
                  setPanel("filter");
                }}
                onHide={(propertyId) => saveView({ viewId: view.id, hidden: [...view.hidden, propertyId] })}
                onAddProperty={() => setAdding(true)}
                editTitleOf={editTitleOf}
              />
              {!rows.length ? <p className="px-1 text-sm text-text-secondary">{filtered ? "No rows match these filters." : EMPTY_COPY.rows}</p> : null}
              {canEdit && !full ? <div>
                <button type="button" onClick={() => addRow()} disabled={actions.addRow.isPending} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-[0.8125rem] text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50">
                  <Plus size={14} aria-hidden="true" /> New row
                </button>
              </div> : null}
            </>}
      {rowsQuery.hasNextPage ? <div>
        <Button size="sm" disabled={rowsQuery.isFetchingNextPage} onClick={() => void rowsQuery.fetchNextPage()}>{rowsQuery.isFetchingNextPage ? "Loading..." : "Load 100 more"}</Button>
      </div> : null}
    </div>
    <p aria-live="polite" className="sr-only">{announcement}</p>
    {adding ? <AddPropertyDialog databaseId={info.id} actions={actions} count={info.schema.properties.length} onClose={() => setAdding(false)} /> : null}
  </div>;
}

// What a view shows (FR-45, FR-49, FR-50): a table's visible properties; a
// board's grouping and up to three properties on each card.
function LayoutPanel({ info, view, canEdit, onSave, onAddProperty }: {
  info: DatabaseInfo; view: DatabaseViewDef; canEdit: boolean;
  onSave: (patch: { hidden?: string[]; groupBy?: string | null; cardProps?: string[] }) => void;
  onAddProperty: () => void;
}) {
  const others = info.schema.properties.filter((property) => property.type !== "title");
  const groupable = info.schema.properties.filter((property) => GROUPABLE_TYPES.includes(property.type));
  const board = view.type === "BOARD";
  return <section aria-label={board ? "Board layout" : "Properties"} className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-subtle p-3">
    {board ? <label className="flex flex-wrap items-center gap-2 text-sm text-text-primary">Group by
      <select value={view.groupBy ?? ""} disabled={!canEdit} onChange={(event) => onSave({ groupBy: event.target.value || null })} className={compactFieldClasses}>
        <option value="">Choose a property</option>
        {groupable.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
      </select>
    </label> : null}
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-xs text-text-muted">{board ? `On each card (up to ${DATABASE_LIMITS.cardProps})` : "Shown in this view"}</legend>
      {others.length ? <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
        {others.map((property) => {
          const checked = board ? view.cardProps.includes(property.id) : !view.hidden.includes(property.id);
          const atLimit = board && !checked && view.cardProps.length >= DATABASE_LIMITS.cardProps;
          return <li key={property.id}>
            <label className="flex min-h-8 items-center gap-2 text-[0.8125rem] text-text-primary">
              <input
                type="checkbox"
                checked={checked}
                disabled={!canEdit || atLimit}
                onChange={(event) => {
                  if (board) onSave({ cardProps: event.target.checked ? [...view.cardProps, property.id] : view.cardProps.filter((id) => id !== property.id) });
                  else onSave({ hidden: event.target.checked ? view.hidden.filter((id) => id !== property.id) : [...view.hidden, property.id] });
                }}
              />
              {property.name}
            </label>
          </li>;
        })}
      </ul> : <p className="text-xs text-text-muted">Only the title so far.</p>}
    </fieldset>
    <div className="flex flex-wrap items-center justify-between gap-2">
      {canEdit ? <Button size="sm" variant="ghost" onClick={onAddProperty}><Plus size={14} aria-hidden="true" /> Add a property</Button> : <span />}
      {!canEdit ? <p className="text-xs text-text-muted">Only editors change what a view shows.</p> : null}
    </div>
  </section>;
}
