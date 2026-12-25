export type TaskViewMode = "board" | "list" | "table" | "swimlane";

export type TaskSortBy = "updated" | "created" | "priority" | "due_date" | "title";
export type TaskSortDirection = "asc" | "desc";

export type TaskSwimlaneGrouping = "status" | "assignee" | "project";
export type TaskTableGrouping = "none" | "status" | "assignee" | "project";

export interface TaskCardProperties {
  priority: boolean;
  description: boolean;
  assignee: boolean;
  dueDate: boolean;
  project: boolean;
  version: boolean;
  planning: boolean;
  ticket: boolean;
}

export const DEFAULT_TASK_CARD_PROPERTIES: TaskCardProperties = {
  priority: true,
  description: false,
  assignee: true,
  dueDate: true,
  project: true,
  version: true,
  planning: true,
  ticket: true,
};
