import crypto from "node:crypto";
import { prisma } from "../../lib/db";
import { CreateWorkspaceInput, JoinWorkspaceInput, UpdateMemberRoleInput } from "@syncra/validators";

const ROLE_RANK: Record<string, number> = {
  EMPLOYEE: 1,
  MANAGER: 2,
  ADMIN: 3,
  OWNER: 4,
};

class WorkspaceActionError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message);
  }
}

export type WorkspaceMembership = {
  workspaceId: string;
  userId: string;
  role: string;
};

export class WorkspaceService {
  /**
   * Creates a new workspace and automatically adds the creator as the OWNER.
   * This is done in a transaction to ensure database consistency.
   */
  static async createWorkspace(userId: string, data: CreateWorkspaceInput) {
    // Generate a URL-safe slug from the name
    const baseSlug = data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)+/g, "");
    const slug = `${baseSlug}-${Math.random().toString(36).substring(2, 8)}`;
    
    // Create workspace and owner membership atomically
    return await prisma.$transaction(async (tx) => {
      const workspace = await tx.workspace.create({
        data: {
          name: data.name,
          slug,
          ownerId: userId,
        }
      });
      
      await tx.workspaceMember.create({
        data: {
          workspaceId: workspace.id,
          userId: userId,
          role: "OWNER",
        }
      });
      
      return workspace;
    });
  }
  
  /**
   * Allows a user to join a workspace using an invite code.
   * New members default to the EMPLOYEE role and are automatically added to
   * all active (non-archived) PUBLIC channels in that workspace.
   */
  static async joinWorkspace(userId: string, data: JoinWorkspaceInput) {
    const code = data.inviteCode.trim();
    const workspace = await prisma.workspace.findUnique({
      where: { inviteCode: code }
    });
    
    if (!workspace) {
      throw new Error("Invalid invite code");
    }
    
    // Check if user is already a member
    const existing = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: workspace.id,
          userId: userId
        }
      }
    });
    
    if (existing) {
      throw new Error("You are already a member of this workspace");
    }
    
    // Create workspace membership as EMPLOYEE and join all active PUBLIC channels atomically
    return await prisma.$transaction(async (tx) => {
      const membership = await tx.workspaceMember.create({
        data: {
          workspaceId: workspace.id,
          userId: userId,
          role: "EMPLOYEE"
        }
      });

      const publicChannels = await tx.channel.findMany({
        where: {
          workspaceId: workspace.id,
          type: "PUBLIC",
          isArchived: false
        },
        select: { id: true }
      });

      if (publicChannels.length > 0) {
        await tx.channelMember.createMany({
          data: publicChannels.map((c) => ({ channelId: c.id, userId })),
          skipDuplicates: true
        });
      }

      return { workspace, membership };
    });
  }
  
  /**
   * Lists all workspaces the user is a member of.
   */
  static async listUserWorkspaces(userId: string) {
    const memberships = await prisma.workspaceMember.findMany({
      where: { userId },
      include: {
        workspace: {
          include: {
            _count: { select: { members: true } },
          },
        },
      },
      orderBy: {
        joinedAt: "asc"
      }
    });
    
    return memberships.map(m => ({
      role: m.role,
      joinedAt: m.joinedAt,
      workspace: m.role === "EMPLOYEE"
        ? { ...m.workspace, inviteCode: undefined }
        : m.workspace,
    }));
  }
  /**
   * Returns a user's membership record for a given workspace.
   * Used by the workspace switch flow to verify access and read the user's role.
   * Returns null if the user is not a member.
   */
  static async getMembership(userId: string, workspaceId: string): Promise<WorkspaceMembership | null> {
    return prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { workspaceId: true, userId: true, role: true },
    });
  }

  /**
   * Updates the workspace name.
   * Returns both the old and updated workspace so the caller can log the change.
   */
  static async update(workspaceId: string, name: string) {
    const oldWorkspace = await prisma.workspace.findUnique({ where: { id: workspaceId } });

    const workspace = await prisma.workspace.update({
      where: { id: workspaceId },
      data: { name },
    });

    return { oldWorkspace, workspace };
  }

  /**
   * Gets aggregated stats for the workspace dashboard.
   */
  static async getSummary(workspaceId: string) {
    const [memberCount, openTasksCount, recentFilesCount, recentMessagesCount] = await Promise.all([
      prisma.workspaceMember.count({ where: { workspaceId } }),
      prisma.task.count({ where: { workspaceId, status: { not: "DONE" }, isArchived: false } }),
      prisma.file.count({ where: { workspaceId, createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } } }),
      prisma.message.count({ where: { workspaceId, createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } } })
    ]);
    
    // Online members would be queried from SocketGateway, but for HTTP API we just return DB stats
    return {
      memberCount,
      openTasksCount,
      recentFilesCount,
      recentMessagesCount
    };
  }

  /**
   * List all members of a workspace.
   */
  static async getMembers(workspaceId: string) {
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: {
        user: {
          select: { id: true, email: true, displayName: true, avatarUrl: true }
        }
      },
      orderBy: { joinedAt: "asc" }
    });
    return members.map(m => ({
      ...m.user,
      role: m.role,
      joinedAt: m.joinedAt
    }));
  }

  /**
   * Update a member's workspace role with strict hierarchy enforcement:
   * - Cannot modify self or OWNER
   * - Actor's rank must exceed target's current rank AND new role rank
   */
  static async updateMemberRole(
    workspaceId: string,
    actorId: string,
    actorRole: string,
    targetUserId: string,
    newRole: UpdateMemberRoleInput["role"]
  ) {
    if (actorId === targetUserId) {
      throw new WorkspaceActionError("You cannot change your own role", 403);
    }

    const [workspace, targetMembership] = await Promise.all([
      prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } }),
      prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
        select: { role: true },
      }),
    ]);

    if (!workspace) {
      throw new WorkspaceActionError("Workspace not found", 404);
    }
    if (!targetMembership) {
      throw new WorkspaceActionError("Member not found in this workspace", 404);
    }
    if (workspace.ownerId === targetUserId || targetMembership.role === "OWNER") {
      throw new WorkspaceActionError("Cannot change the workspace owner's role", 403);
    }

    const actorRank = ROLE_RANK[actorRole] ?? 0;
    const targetCurrentRank = ROLE_RANK[targetMembership.role] ?? 0;
    const targetNewRank = ROLE_RANK[newRole] ?? 0;

    if (actorRank <= targetCurrentRank) {
      throw new WorkspaceActionError(
        "Forbidden - You cannot change the role of a member with an equal or higher role",
        403
      );
    }

    if (actorRank <= targetNewRank) {
      throw new WorkspaceActionError(
        "Forbidden - You cannot assign a role equal to or higher than your own",
        403
      );
    }

    const updated = await prisma.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
      data: { role: newRole },
      select: { workspaceId: true, userId: true, role: true },
    });

    return {
      fromRole: targetMembership.role,
      toRole: newRole,
      member: updated,
    };
  }

  /**
   * Remove a member from the workspace with strict hierarchy enforcement:
   * - Cannot remove self or OWNER
   * - Actor's rank must strictly exceed target's rank
   */
  static async removeMember(
    workspaceId: string,
    userIdToRemove: string,
    actorId: string,
    actorRole: string
  ) {
    if (actorId === userIdToRemove) {
      throw new WorkspaceActionError("You cannot remove yourself from the workspace", 403);
    }

    const [workspace, targetMembership] = await Promise.all([
      prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } }),
      prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: userIdToRemove } },
        select: { role: true },
      }),
    ]);

    if (!workspace) {
      throw new WorkspaceActionError("Workspace not found", 404);
    }
    if (!targetMembership) {
      throw new WorkspaceActionError("Member not found in this workspace", 404);
    }
    if (workspace.ownerId === userIdToRemove || targetMembership.role === "OWNER") {
      throw new WorkspaceActionError("Cannot remove the workspace owner", 403);
    }

    const actorRank = ROLE_RANK[actorRole] ?? 0;
    const targetRank = ROLE_RANK[targetMembership.role] ?? 0;

    if (actorRank <= targetRank) {
      throw new WorkspaceActionError(
        "Forbidden - You cannot remove a member with an equal or higher role",
        403
      );
    }

    await prisma.workspaceMember.delete({
      where: {
        workspaceId_userId: { workspaceId, userId: userIdToRemove }
      }
    });

    return { removedUserId: userIdToRemove, removedRole: targetMembership.role };
  }

  /**
   * Rotate the workspace invite code, immediately invalidating old invite links.
   */
  static async regenerateInviteCode(workspaceId: string): Promise<string> {
    const inviteCode = crypto.randomBytes(8).toString("base64url");
    const updated = await prisma.workspace.update({
      where: { id: workspaceId },
      data: { inviteCode },
      select: { inviteCode: true },
    });
    return updated.inviteCode;
  }

  /**
   * Get audit logs for a workspace.
   */
  static async getAuditLogs(workspaceId: string) {
    const logs = await prisma.auditLog.findMany({
      where: { workspaceId },
      include: {
        actor: { select: { id: true, displayName: true, email: true } }
      },
      orderBy: { createdAt: "desc" },
      take: 100
    });
    return logs;
  }
}
