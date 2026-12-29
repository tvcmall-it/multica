export type TaskViewMode = "board" | "list" | "table" | "swimlane";

export type TaskSortBy = "updated" | "created" | "priority" | "expected_launch" | "title";
export type TaskSortDirection = "asc" | "desc";

export type TaskSwimlaneGrouping = "status" | "assignee" | "project";
export type TaskTableGrouping = "none" | "status" | "assignee" | "project";

export interface TaskCardProperties {
  priority: boolean;
  description: boolean;
  assignee: boolean;
  expectedLaunch: boolean;
  project: boolean;
  version: boolean;
  planning: boolean;
  ticket: boolean;
}

export const DEFAULT_TASK_CARD_PROPERTIES: TaskCardProperties = {
  priority: true,
  description: false,
  assignee: true,
  expectedLaunch: true,
  project: true,
  version: true,
  planning: true,
  ticket: true,
};
