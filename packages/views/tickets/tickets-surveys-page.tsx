"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  CircleUser,
  Eye,
  FileText,
  FolderKanban,
  Star,
  X,
} from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { DataTable } from "@multica/ui/components/ui/data-table";
import { TableCell, TableRow } from "@multica/ui/components/ui/table";
import { cn } from "@multica/ui/lib/utils";
import { AppLink } from "../navigation";
import { useT } from "../i18n";
import {
  CollectionPageHeader,
  CollectionPageState,
  CollectionSearch,
} from "../layout/collection-page";
import { ticketApi, type TicketSurveyRecordDTO, type TicketSurveyStatus } from "./api";
import { InitialAvatar } from "./labels";
import { ticketPaths } from "./routes";
import { SurveyDetailDialog } from "./components/survey-detail-dialog";
import {
  SurveyStatusFilterMenu,
  surveyRecordStatus,
} from "./components/survey-status-filter-menu";
import { TicketWorkbenchShell } from "./workbench-shell";

const SURVEY_ANSWER_COLUMN_IDS = new Set([
  "resolution",
  "value",
  "value_detail",
  "experience",
  "optimization",
  "suggestion",
]);
const SURVEY_PAGE_SIZE = 20;
type PageItem = number | "ellipsis";

function buildPageItems(current: number, count: number): PageItem[] {
  if (count <= 5) return Array.from({ length: count }, (_, index) => index);
  const items: PageItem[] = [0];
  const start = Math.max(1, current - 1);
  const end = Math.min(count - 2, current + 1);
  if (start > 1) items.push("ellipsis");
  for (let index = start; index <= end; index += 1) items.push(index);
  if (end < count - 2) items.push("ellipsis");
  items.push(count - 1);
  return items;
}

export function TicketsSurveysPage() {
  const { t } = useT("tickets");
  const [records, setRecords] = useState<TicketSurveyRecordDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [statusFilters, setStatusFilters] = useState<TicketSurveyStatus[]>([]);
  const [projectFilters, setProjectFilters] = useState<string[]>([]);
  const [ownerFilters, setOwnerFilters] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const detailRecord = detailId
    ? records.find((record) => record.id === detailId) ?? null
    : null;

  const statusLabel = (status: TicketSurveyStatus): string => {
    switch (status) {
      case "collected":
        return t(($) => $.survey_info.status_collected);
      case "archived":
        return t(($) => $.survey_info.status_archived);
      default:
        return t(($) => $.survey_info.status_collecting);
    }
  };

  const projectValueOf = (record: TicketSurveyRecordDTO): string =>
    record.project_id?.trim() ||
    record.project_name?.trim() ||
    "__none__";
  const projectLabelOf = (record: TicketSurveyRecordDTO): string =>
    record.project_name?.trim() ||
    record.project_id?.trim() ||
    t(($) => $.common.no_project);
  const ownerValueOf = (record: TicketSurveyRecordDTO): string =>
    record.owner_name?.trim() || "__none__";
  const ownerLabelOf = (record: TicketSurveyRecordDTO): string =>
    record.owner_name?.trim() || t(($) => $.common.unassigned);

  const visibleRecords = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return records.filter((record) => {
      if (
        statusFilters.length > 0 &&
        !statusFilters.includes(surveyRecordStatus(record))
      ) {
        return false;
      }
      if (
        projectFilters.length > 0 &&
        !projectFilters.includes(projectValueOf(record))
      ) {
        return false;
      }
      if (
        ownerFilters.length > 0 &&
        !ownerFilters.includes(ownerValueOf(record))
      ) {
        return false;
      }
      if (!needle) return true;
      const haystack = [
        record.ticket_number,
        record.ticket_title,
        record.project_name,
        record.project_id,
        record.owner_name,
        record.submitter_name,
        statusLabel(surveyRecordStatus(record)),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerFilters, projectFilters, query, records, statusFilters]);
  const pageCount = Math.max(
    1,
    Math.ceil(visibleRecords.length / SURVEY_PAGE_SIZE),
  );
  const currentPage = Math.min(pageIndex, pageCount - 1);
  const pagedRecords = useMemo(
    () =>
      visibleRecords.slice(
        currentPage * SURVEY_PAGE_SIZE,
        (currentPage + 1) * SURVEY_PAGE_SIZE,
      ),
    [currentPage, visibleRecords],
  );
  const pageItems = buildPageItems(currentPage, pageCount);

  useEffect(() => {
    setPageIndex(0);
  }, [ownerFilters, projectFilters, query, statusFilters]);

  useEffect(() => {
    if (pageIndex > pageCount - 1) {
      setPageIndex(Math.max(0, pageCount - 1));
    }
  }, [pageCount, pageIndex]);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      setRecords(await ticketApi.listSurveyRecords());
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const archiveRecord = useCallback(
    async (id: string) => {
      if (archivingId) return;
      setArchivingId(id);
      try {
        await ticketApi.archiveSurveyRecord(id);
        setRecords((current) =>
          current.map((record) =>
            record.id === id ? { ...record, status: "archived" } : record,
          ),
        );
      } catch {
        toast.error(t(($) => $.survey_info.archive_failed));
      } finally {
        setArchivingId(null);
      }
    },
    [archivingId, t],
  );

  const columns = useMemo<ColumnDef<TicketSurveyRecordDTO>[]>(() => {
    const unanswered = () => (
      <span className="truncate text-muted-foreground">
        {t(($) => $.survey_info.unanswered)}
      </span>
    );
    const resolutionLabel = (value: string): string => {
      switch (value) {
        case "resolved":
          return t(($) => $.survey_info.resolution_resolved);
        case "partial":
          return t(($) => $.survey_info.resolution_partial);
        case "unresolved":
          return t(($) => $.survey_info.resolution_unresolved);
        default:
          return "";
      }
    };
    const valueLabel = (value: string): string => {
      switch (value) {
        case "above":
          return t(($) => $.survey_info.value_above);
        case "expected":
          return t(($) => $.survey_info.value_expected);
        case "below":
          return t(($) => $.survey_info.value_below);
        default:
          return "";
      }
    };
    const optimizationLabel = (value: string): string => {
      switch (value) {
        case "yes":
          return t(($) => $.survey_info.optimization_yes);
        case "no":
          return t(($) => $.survey_info.optimization_no);
        default:
          return "";
      }
    };
    const shortText = (text: string, max = 3): string => {
      const chars = Array.from(text.trim());
      return chars.length > max
        ? `${chars.slice(0, max).join("")}…`
        : chars.join("");
    };
    const textCell = (value: string | undefined) => {
      const text = value?.trim() ?? "";
      if (!text) return unanswered();
      return (
        <span className="block truncate text-caption text-foreground" title={text}>
          {shortText(text)}
        </span>
      );
    };
    const answerCell = (value: string) => {
      if (!value) return unanswered();
      return <span className="truncate text-caption text-foreground">{value}</span>;
    };
    const shortAnswerCell = (value: string) => {
      if (!value) return unanswered();
      return (
        <span className="block truncate text-caption text-foreground" title={value}>
          {shortText(value)}
        </span>
      );
    };

    return [
      {
        id: "ticket_number",
        size: 92,
        minSize: 80,
        maxSize: 130,
        header: () => t(($) => $.survey_info.col_ticket_number),
        cell: ({ row }) => (
          <AppLink
            href={ticketPaths.ticketDetail(row.original.ticket_id)}
            className="block truncate text-caption tabular-nums text-muted-foreground hover:text-foreground"
          >
            {row.original.ticket_number || row.original.ticket_id}
          </AppLink>
        ),
      },
      {
        id: "ticket_title",
        size: 190,
        minSize: 160,
        maxSize: 480,
        meta: { grow: true },
        header: () => t(($) => $.survey_info.col_ticket_title),
        cell: ({ row }) => {
          const title = row.original.ticket_title?.trim() ?? "";
          if (!title) return unanswered();
          return (
            <AppLink
              href={ticketPaths.ticketDetail(row.original.ticket_id)}
              className="block truncate font-medium text-foreground hover:text-brand"
              title={title}
            >
              {title}
            </AppLink>
          );
        },
      },
      {
        id: "owner",
        size: 96,
        minSize: 84,
        maxSize: 160,
        header: () => t(($) => $.survey_info.col_owner),
        cell: ({ row }) => {
          const owner = row.original.owner_name?.trim() || t(($) => $.common.unassigned);
          return (
            <span className="flex min-w-0 items-center gap-1.5">
              <InitialAvatar name={owner} className="size-5 shrink-0 text-micro" />
              <span className="truncate text-caption text-foreground">{owner}</span>
            </span>
          );
        },
      },
      {
        id: "resolution",
        size: 104,
        minSize: 88,
        maxSize: 180,
        header: () => t(($) => $.survey_info.col_resolution),
        cell: ({ row }) =>
          answerCell(resolutionLabel(row.original.q04_resolution)),
      },
      {
        id: "value",
        size: 92,
        minSize: 80,
        maxSize: 160,
        header: () => t(($) => $.survey_info.col_value),
        cell: ({ row }) => answerCell(valueLabel(row.original.q05_value)),
      },
      {
        id: "value_detail",
        size: 140,
        minSize: 120,
        maxSize: 360,
        meta: { grow: true },
        header: () => t(($) => $.survey_info.col_value_detail),
        cell: ({ row }) => textCell(row.original.q06_value_detail),
      },
      {
        id: "experience",
        size: 96,
        minSize: 84,
        maxSize: 150,
        header: () => t(($) => $.survey_info.col_experience),
        cell: ({ row }) => {
          const score = row.original.q07_experience;
          if (!row.original.completed || !score) return unanswered();
          return (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-caption tabular-nums text-foreground">
              <Star className="size-3.5 shrink-0 text-warning" />
              <span className="truncate">{`${score} / 5`}</span>
            </span>
          );
        },
      },
      {
        id: "optimization",
        size: 108,
        minSize: 90,
        maxSize: 180,
        header: () => t(($) => $.survey_info.col_optimization),
        cell: ({ row }) =>
          shortAnswerCell(optimizationLabel(row.original.q08_optimization)),
      },
      {
        id: "suggestion",
        size: 140,
        minSize: 120,
        maxSize: 360,
        meta: { grow: true },
        header: () => t(($) => $.survey_info.col_suggestion),
        cell: ({ row }) => textCell(row.original.q09_suggestion),
      },
      {
        id: "submitter",
        size: 100,
        minSize: 86,
        maxSize: 180,
        header: () => t(($) => $.survey_info.col_submitter),
        cell: ({ row }) => {
          const submitter =
            row.original.submitter_name?.trim() ||
            t(($) => $.common.unassigned);
          return (
            <span className="flex min-w-0 items-center gap-1.5">
              <InitialAvatar
                name={submitter}
                className="size-5 shrink-0 text-micro"
              />
              <span className="truncate text-caption text-foreground">
                {submitter}
              </span>
            </span>
          );
        },
      },
      {
        id: "actions",
        size: 148,
        minSize: 136,
        maxSize: 200,
        header: () => t(($) => $.survey_info.col_actions),
        cell: ({ row }) => {
          const archived = surveyRecordStatus(row.original) === "archived";
          const busy = archivingId === row.original.id;
          return (
            <div className="flex items-center gap-0.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDetailId(row.original.id)}
                className="h-7 cursor-pointer gap-1 px-1.5 text-caption text-muted-foreground hover:text-foreground"
              >
                <Eye className="size-3.5 shrink-0" />
                {t(($) => $.survey_info.detail_view)}
              </Button>
              {archived ? (
                <span className="px-1 text-caption text-muted-foreground">
                  {t(($) => $.survey_info.archive_action_done)}
                </span>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={archivingId !== null}
                  onClick={() => void archiveRecord(row.original.id)}
                  className="h-7 cursor-pointer gap-1 px-1.5 text-caption text-muted-foreground hover:text-foreground"
                >
                  <Archive className="size-3.5 shrink-0" />
                  {busy
                    ? t(($) => $.survey_info.archive_action_busy)
                    : t(($) => $.survey_info.archive_action)}
                </Button>
              )}
            </div>
          );
        },
      },
    ];
  }, [archiveRecord, archivingId, t]);

  const table = useReactTable({
    data: pagedRecords,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    enableSortingRemoval: false,
  });

  return (
    <TicketWorkbenchShell active="tickets">
      <div className="flex min-h-0 flex-1 flex-col">
        <CollectionPageHeader
          icon={FileText}
          title={t(($) => $.survey_info.title)}
          tools={
            <>
              <SurveyStatusFilterMenu
                records={records}
                value={statusFilters}
                onChange={setStatusFilters}
                projectValue={projectFilters}
                onProjectChange={setProjectFilters}
                ownerValue={ownerFilters}
                onOwnerChange={setOwnerFilters}
              />
              <CollectionSearch
                value={query}
                onChange={setQuery}
                label={t(($) => $.survey_info.search_placeholder)}
              />
            </>
          }
        />
        {(statusFilters.length > 0 ||
          projectFilters.length > 0 ||
          ownerFilters.length > 0) && (
          <div className="mx-4 mb-2 flex shrink-0 flex-wrap items-center gap-1.5 rounded-lg bg-muted/50 px-2 py-1.5">
            {statusFilters.length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-0.5 text-caption text-foreground">
                <CircleDot className="size-3 shrink-0 text-muted-foreground" />
                <span className="text-muted-foreground">
                  {t(($) => $.survey_info.filter_status)}
                </span>
                <span className="font-medium">
                  {statusFilters.map(statusLabel).join("、")}
                </span>
                <button
                  type="button"
                  aria-label={t(($) => $.filters.chip_remove, {
                    name: t(($) => $.survey_info.filter_status),
                  })}
                  onClick={() => setStatusFilters([])}
                  className="ml-0.5 inline-flex size-4 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </span>
            )}
            {projectFilters.length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-0.5 text-caption text-foreground">
                <FolderKanban className="size-3 shrink-0 text-muted-foreground" />
                <span className="text-muted-foreground">
                  {t(($) => $.survey_info.filter_project)}
                </span>
                <span className="font-medium">
                  {projectFilters
                    .map((value) => {
                      const record = records.find(
                        (item) => projectValueOf(item) === value,
                      );
                      return record ? projectLabelOf(record) : value;
                    })
                    .join("、")}
                </span>
                <button
                  type="button"
                  aria-label={t(($) => $.filters.chip_remove, {
                    name: t(($) => $.survey_info.filter_project),
                  })}
                  onClick={() => setProjectFilters([])}
                  className="ml-0.5 inline-flex size-4 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </span>
            )}
            {ownerFilters.length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-0.5 text-caption text-foreground">
                <CircleUser className="size-3 shrink-0 text-muted-foreground" />
                <span className="text-muted-foreground">
                  {t(($) => $.survey_info.filter_owner)}
                </span>
                <span className="font-medium">
                  {ownerFilters
                    .map((value) => {
                      const record = records.find(
                        (item) => ownerValueOf(item) === value,
                      );
                      return record ? ownerLabelOf(record) : value;
                    })
                    .join("、")}
                </span>
                <button
                  type="button"
                  aria-label={t(($) => $.filters.chip_remove, {
                    name: t(($) => $.survey_info.filter_owner),
                  })}
                  onClick={() => setOwnerFilters([])}
                  className="ml-0.5 inline-flex size-4 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </span>
            )}
            <span className="ml-auto flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setStatusFilters([]);
                  setProjectFilters([]);
                  setOwnerFilters([]);
                }}
                className="h-6 px-2 text-caption text-muted-foreground"
              >
                {t(($) => $.filters.chip_clear)}
              </Button>
            </span>
          </div>
        )}
        {loading ? (
          <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-label text-muted-foreground">
            <Spinner className="size-4" />
            {t(($) => $.survey_info.loading)}
          </div>
        ) : failed ? (
          <CollectionPageState
            icon={FileText}
            tone="destructive"
            title={t(($) => $.survey_info.load_failed)}
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col px-2 pb-6">
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface">
              <DataTable
                table={table}
                emptyMessage={
                  statusFilters.length > 0 ||
                  projectFilters.length > 0 ||
                  ownerFilters.length > 0 ||
                  query.trim() !== ""
                    ? t(($) => $.filters.no_results)
                    : t(($) => $.survey_info.empty_title)
                }
                className="min-h-0 flex-1"
                getRowProps={(row) => ({
                  "data-mc": "survey-info-row",
                  "data-parity": row.index % 2 === 0 ? "even" : "odd",
                  className: "hover:bg-issue-row-hover",
                })}
                renderRow={(row) => {
                  if (surveyRecordStatus(row.original) !== "collecting") {
                    return null;
                  }
                  const cells = row.getVisibleCells();
                  const firstAnswerIndex = cells.findIndex((cell) =>
                    SURVEY_ANSWER_COLUMN_IDS.has(cell.column.id),
                  );
                  if (firstAnswerIndex < 0) return null;
                  const answerCount = cells.filter((cell) =>
                    SURVEY_ANSWER_COLUMN_IDS.has(cell.column.id),
                  ).length;
                  return (
                    <TableRow
                      key={row.id}
                      data-mc="survey-info-row"
                      data-parity={row.index % 2 === 0 ? "even" : "odd"}
                      data-status="collecting"
                      className="group hover:bg-issue-row-hover"
                    >
                      {cells.map((cell, index) => {
                        if (index === firstAnswerIndex) {
                          return (
                            <TableCell
                              key="survey-collecting"
                              colSpan={answerCount}
                              className="overflow-hidden border-r px-4 py-2 last:border-r-0"
                            >
                              <span className="inline-flex items-center gap-1.5 text-caption text-warning">
                                <CircleDot className="size-3.5 shrink-0" />
                                {t(($) => $.survey_info.status_collecting)}
                              </span>
                            </TableCell>
                          );
                        }
                        if (SURVEY_ANSWER_COLUMN_IDS.has(cell.column.id)) {
                          return null;
                        }
                        return (
                          <TableCell
                            key={cell.id}
                            data-column-id={cell.column.id}
                            className="overflow-hidden border-r px-4 py-2 last:border-r-0"
                          >
                            {flexRender(
                              cell.column.columnDef.cell,
                              cell.getContext(),
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  );
                }}
              />
              {visibleRecords.length > 0 && (
                <div
                  data-mc="survey-info-pagination"
                  className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-caption text-muted-foreground"
                >
                  <span className="tabular-nums">
                    {t(($) => $.survey_info.pagination_total, {
                      total: visibleRecords.length,
                    })}
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    <nav
                      aria-label={t(($) => $.survey_info.pagination_label)}
                      className="flex items-center gap-1"
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={currentPage <= 0}
                        aria-label={t(($) => $.survey_info.page_prev)}
                        onClick={() => setPageIndex(Math.max(0, currentPage - 1))}
                        className="text-muted-foreground"
                      >
                        <ChevronLeft className="size-4" />
                      </Button>
                      {pageItems.map((item, itemIndex) =>
                        item === "ellipsis" ? (
                          <span
                            key={`ellipsis-${itemIndex}`}
                            aria-hidden
                            className="px-1 text-muted-foreground"
                          >
                            …
                          </span>
                        ) : (
                          <Button
                            key={item}
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-current={
                              item === currentPage ? "page" : undefined
                            }
                            onClick={() => setPageIndex(item)}
                            className={cn(
                              "h-7 min-w-7 cursor-pointer px-2 text-caption tabular-nums text-muted-foreground hover:text-foreground",
                              item === currentPage &&
                                "bg-surface-selected font-medium text-foreground",
                            )}
                          >
                            {item + 1}
                          </Button>
                        ),
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={currentPage >= pageCount - 1}
                        aria-label={t(($) => $.survey_info.page_next)}
                        onClick={() =>
                          setPageIndex(Math.min(pageCount - 1, currentPage + 1))
                        }
                        className="text-muted-foreground"
                      >
                        <ChevronRight className="size-4" />
                      </Button>
                    </nav>
                    <span className="tabular-nums">
                      {t(($) => $.survey_info.page_indicator, {
                        page: currentPage + 1,
                        pages: pageCount,
                      })}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <SurveyDetailDialog
        record={detailRecord}
        open={Boolean(detailRecord)}
        onOpenChange={(open) => {
          if (!open) setDetailId(null);
        }}
      />
    </TicketWorkbenchShell>
  );
}
