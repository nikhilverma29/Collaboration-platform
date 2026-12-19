import { Request, Response, NextFunction } from "express";
import { prisma } from "../lib/db";

/**
 * Middleware: requireWorkspace
 * Ensures the authenticated user has an active workspace context and verifies
 * live membership + role from PostgreSQL so demotions and removals take effect immediately.
 * Must be used AFTER `requireAuth`.
 */
export async function requireWorkspace(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ success: false, error: "Unauthorized - Authentication required" });
    return;
  }

  if (!req.user.workspaceId || !req.user.role) {
    res.status(403).json({ success: false, error: "Forbidden - Active workspace context required" });
    return;
  }

  try {
    const membership = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: req.user.workspaceId,
          userId: req.user.userId,
        },
      },
      select: { role: true },
    });

    if (!membership) {
      res.status(403).json({
        success: false,
        error: "Forbidden - You are not a member of this workspace",
      });
      return;
    }

    // Override potentially stale JWT role with live DB role
    req.user.role = membership.role;
    next();
  } catch (error) {
    console.error("[TENANT] Failed to verify live workspace membership:", error);
    res.status(500).json({ success: false, error: "Failed to verify workspace membership" });
  }
}
