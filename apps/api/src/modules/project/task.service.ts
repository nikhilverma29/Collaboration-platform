import { prisma } from "../../lib/db";
import {
  CreateTaskInput,
  UpdateTaskInput,
  MoveTaskInput,
  TaskFilterQuery,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  WorkspaceRole,
} from "@syncra/validators";
import { Prisma, TaskStatus } from "@prisma/client";
import { deriveProjectKey } from "../../lib/project-key";

export const TASK_COLUMN_PROJECT_INCLUDE = {
  select: {
    id: true,
    name: true,
    board: {
      select: {
        project: {
          select: { id: true, name: true, key: true },
        },
      },
    },
  },
} as const;

export function attachProjectInfo<
  T extends {
    column?: {
      id?: string;
      name?: string;
      board?: { project?: { id: string; name: string; key: string | null } } | null;
    } | null;
  }
>(task: T) {
  const project = task.column?.board?.project ?? null;
  return {
    ...task,
    projectKey: project?.key ?? null,
    project,
  };
}

export class TaskService {
  
  /**
   * List tasks for a project with optional filtering.
   */
  static async list(workspaceId: string, query: TaskFilterQuery) {
    const where: Prisma.TaskWhereInput = {
      workspaceId,
      projectId: query.projectId,
      isArchived: false,
    };

    if (query.assigneeId) where.assigneeId = query.assigneeId;
    if (query.priority) where.priority = query.priority;
    if (query.status) where.status = query.status;
    if (query.label) where.labels = { contains: query.label, mode: 'insensitive' };

    const tasks = await prisma.task.findMany({
      where,
      include: {
        assignee: { select: { id: true, displayName: true, avatarUrl: true } },
        reporter: { select: { id: true, displayName: true, avatarUrl: true } },
        column: TASK_COLUMN_PROJECT_INCLUDE,
      },
      orderBy: [
        { columnId: 'asc' },
        { position: 'asc' }
      ]
    });

    return tasks.map(attachProjectInfo);
  }

  /**
   * Get full details of a single task, including its history.
   */
  static async getById(taskId: string, workspaceId: string) {
    const task = await prisma.task.findFirst({
      where: { id: taskId, workspaceId },
      include: {
        assignee: { select: { id: true, displayName: true, avatarUrl: true } },
        reporter: { select: { id: true, displayName: true, avatarUrl: true } },
        column: TASK_COLUMN_PROJECT_INCLUDE,
        history: {
          orderBy: { createdAt: 'desc' },
          include: { actor: { select: { id: true, displayName: true, avatarUrl: true } } }
        }
      },
    });

    return task ? attachProjectInfo(task) : null;
  }

  /**
   * Create a new task.
   */
  static async create(workspaceId: string, actorId: string, data: CreateTaskInput) {
    let position = data.position;
    if (position === undefined) {
      const lastTask = await prisma.task.findFirst({
        where: { columnId: data.columnId },
        orderBy: { position: "desc" },
      });
      position = lastTask ? lastTask.position + 1 : 0;
    }

    // Run creation, atomic per-project sequence increment, and initial history log in a transaction
    return prisma.$transaction(async (tx) => {
      const updatedProj = await tx.project.update({
        where: { id: data.projectId },
        data: { nextSeq: { increment: 1 } },
        select: { nextSeq: true, key: true, name: true, workspaceId: true },
      });

      let assignedSeqId = updatedProj.nextSeq - 1;
      const maxSeqAgg = await tx.task.aggregate({
        where: { projectId: data.projectId },
        _max: { seqId: true },
      });
      const minNextSeq = (maxSeqAgg._max.seqId ?? 0) + 1;

      const projectPatch: Prisma.ProjectUpdateInput = {};
      if (assignedSeqId < minNextSeq) {
        assignedSeqId = minNextSeq;
        projectPatch.nextSeq = assignedSeqId + 1;
      }
      if (!updatedProj.key) {
        const wsProjects = await tx.project.findMany({
          where: { workspaceId: updatedProj.workspaceId },
          select: { key: true },
        });
        const existingKeys = wsProjects.map((p) => p.key).filter((k): k is string => Boolean(k));
        projectPatch.key = deriveProjectKey(updatedProj.name, existingKeys);
      }
      if (Object.keys(projectPatch).length > 0) {
        await tx.project.update({
          where: { id: data.projectId },
          data: projectPatch,
        });
      }

      const task = await tx.task.create({
        data: {
          workspaceId,
          projectId: data.projectId,
          columnId: data.columnId,
          seqId: assignedSeqId,
          title: data.title,
          description: data.description,
          priority: data.priority,
          status: data.status,
          labels: data.labels,
          assigneeId: data.assigneeId,
          dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
          reporterId: actorId,
          position,
        },
        include: {
          assignee: { select: { id: true, displayName: true, avatarUrl: true } },
          reporter: { select: { id: true, displayName: true, avatarUrl: true } },
          column: TASK_COLUMN_PROJECT_INCLUDE,
        },
      });

      await tx.taskHistory.create({
        data: {
          taskId: task.id,
          actorId,
          action: "CREATED",
          metadata: { title: task.title, columnId: task.columnId }
        }
      });

      return attachProjectInfo(task);
    });
  }

  /**
   * Update task details (title, description, priority, assignee, etc).
   * Note: Moving between columns/positions should use move() instead for clean history.
   */
  static async update(taskId: string, workspaceId: string, actorId: string, data: UpdateTaskInput) {
    return prisma.$transaction(async (tx) => {
      const oldTask = await tx.task.findUniqueOrThrow({ where: { id: taskId, workspaceId } });

      const task = await tx.task.update({
        where: { id: taskId, workspaceId },
        data: {
          ...data,
          dueDate: data.dueDate ? new Date(data.dueDate) : data.dueDate === null ? null : undefined,
        },
        include: {
          assignee: { select: { id: true, displayName: true, avatarUrl: true } },
          reporter: { select: { id: true, displayName: true, avatarUrl: true } },
          column: TASK_COLUMN_PROJECT_INCLUDE,
        }
      });

      // Generate appropriate history records based on what changed
      const historyEntries: Prisma.TaskHistoryCreateManyInput[] = [];
      
      if (oldTask.assigneeId !== task.assigneeId) {
        historyEntries.push({
          taskId, actorId, 
          action: task.assigneeId ? "ASSIGNED" : "UNASSIGNED",
          metadata: { from: oldTask.assigneeId, to: task.assigneeId }
        });
      }
      
      if (oldTask.priority !== task.priority) {
        historyEntries.push({
          taskId, actorId, action: "PRIORITY_CHANGED",
          metadata: { from: oldTask.priority, to: task.priority }
        });
      }

      if (oldTask.status !== task.status) {
        historyEntries.push({
          taskId, actorId, action: "STATUS_CHANGED",
          metadata: { from: oldTask.status, to: task.status }
        });
      }

      if (data.isArchived && !oldTask.isArchived) {
        historyEntries.push({ taskId, actorId, action: "ARCHIVED" });
      }

      // Fallback generic update if other fields changed
      if (historyEntries.length === 0 && (data.title || data.description || data.labels || data.dueDate !== undefined)) {
        historyEntries.push({ taskId, actorId, action: "UPDATED" });
      }

      if (historyEntries.length > 0) {
        await tx.taskHistory.createMany({ data: historyEntries });
      }

      return attachProjectInfo(task);
    });
  }

  /**
   * Move a task (drag and drop) to a new position, potentially in a new column.
   */
  static async move(taskId: string, workspaceId: string, actorId: string, data: MoveTaskInput) {
    return prisma.$transaction(async (tx) => {
      const oldTask = await tx.task.findUniqueOrThrow({ where: { id: taskId, workspaceId } });

      const newColumnId = data.columnId || oldTask.columnId;
      const changedColumn = oldTask.columnId !== newColumnId;

      let mappedStatus: TaskStatus | undefined;
      if (changedColumn) {
        const targetColumn = await tx.column.findFirst({
          where: { id: newColumnId, board: { project: { workspaceId } } },
          select: { name: true },
        });
        if (!targetColumn) {
          throw new Error("Target column not found in this workspace");
        }
        const lower = targetColumn.name.toLowerCase();
        if (lower.includes("to do") || lower.includes("todo") || lower.includes("backlog")) {
          mappedStatus = "TODO";
        } else if (lower.includes("progress") || lower.includes("doing") || lower.includes("active")) {
          mappedStatus = "IN_PROGRESS";
        } else if (lower.includes("review") || lower.includes("testing") || lower.includes("qa")) {
          mappedStatus = "IN_REVIEW";
        } else if (lower.includes("done") || lower.includes("complete") || lower.includes("finish")) {
          mappedStatus = "DONE";
        }
      }

      const task = await tx.task.update({
        where: { id: taskId, workspaceId },
        data: {
          columnId: newColumnId,
          position: data.position,
          ...(mappedStatus ? { status: mappedStatus } : {}),
        },
        include: {
          assignee: { select: { id: true, displayName: true, avatarUrl: true } },
          reporter: { select: { id: true, displayName: true, avatarUrl: true } },
          column: TASK_COLUMN_PROJECT_INCLUDE,
        },
      });

      const historyEntries: Prisma.TaskHistoryCreateManyInput[] = [];
      if (changedColumn) {
        historyEntries.push({
          taskId,
          actorId,
          action: "MOVED",
          metadata: { fromColumn: oldTask.columnId, toColumn: newColumnId },
        });
      }
      if (mappedStatus && oldTask.status !== task.status) {
        historyEntries.push({
          taskId,
          actorId,
          action: "STATUS_CHANGED",
          metadata: { from: oldTask.status, to: task.status },
        });
      }
      if (historyEntries.length > 0) {
        await tx.taskHistory.createMany({ data: historyEntries });
      }

      return attachProjectInfo(task);
    });
  }

  /**
   * Delete a task.
   * Allowed for users with TASK_DELETE permission (OWNER/ADMIN/MANAGER) OR the task reporter.
   */
  static async delete(taskId: string, workspaceId: string, actorId: string, actorRole?: WorkspaceRole) {
    const task = await prisma.task.findFirst({
      where: { id: taskId, workspaceId },
      select: { id: true, reporterId: true },
    });

    if (!task) {
      const err = new Error("Task not found") as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }

    const canDeleteAny =
      actorRole === WorkspaceRole.OWNER ||
      (actorRole ? Boolean(ROLE_PERMISSIONS[actorRole]?.includes(PERMISSIONS.TASK_DELETE)) : false);

    if (!canDeleteAny && task.reporterId !== actorId) {
      const err = new Error("Forbidden - You can only delete tasks you created") as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }

    // Delete cascades to TaskHistory automatically
    return prisma.task.delete({
      where: { id: taskId, workspaceId },
    });
  }

  // ── Subtasks ─────────────────────────────────────────────────────────────
  static async listSubtasks(taskId: string, workspaceId: string) {
    await prisma.task.findUniqueOrThrow({ where: { id: taskId, workspaceId } });
    return prisma.taskSubtask.findMany({
      where: { taskId },
      orderBy: { createdAt: "asc" },
    });
  }

  static async createSubtask(taskId: string, workspaceId: string, title: string) {
    await prisma.task.findUniqueOrThrow({ where: { id: taskId, workspaceId } });
    return prisma.taskSubtask.create({
      data: { taskId, title },
    });
  }

  static async toggleSubtask(subtaskId: string, workspaceId: string, done: boolean) {
    const subtask = await prisma.taskSubtask.findUniqueOrThrow({
      where: { id: subtaskId },
      include: { task: { select: { workspaceId: true } } },
    });
    if (subtask.task.workspaceId !== workspaceId) {
      throw new Error("Unauthorized");
    }
    return prisma.taskSubtask.update({
      where: { id: subtaskId },
      data: { done },
    });
  }

  static async deleteSubtask(subtaskId: string, workspaceId: string) {
    const subtask = await prisma.taskSubtask.findUniqueOrThrow({
      where: { id: subtaskId },
      include: { task: { select: { workspaceId: true } } },
    });
    if (subtask.task.workspaceId !== workspaceId) {
      throw new Error("Unauthorized");
    }
    return prisma.taskSubtask.delete({
      where: { id: subtaskId },
    });
  }

  // ── Comments ─────────────────────────────────────────────────────────────
  static async listComments(taskId: string, workspaceId: string) {
    await prisma.task.findUniqueOrThrow({ where: { id: taskId, workspaceId } });
    return prisma.taskComment.findMany({
      where: { taskId },
      include: {
        author: {
          select: { id: true, displayName: true, avatarUrl: true },
        },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  static async createComment(
    taskId: string,
    workspaceId: string,
    authorId: string,
    content: string,
    isSystem: boolean = false
  ) {
    await prisma.task.findUniqueOrThrow({ where: { id: taskId, workspaceId } });
    return prisma.taskComment.create({
      data: {
        taskId,
        authorId,
        content,
        isSystem,
      },
      include: {
        author: {
          select: { id: true, displayName: true, avatarUrl: true },
        },
      },
    });
  }
}
