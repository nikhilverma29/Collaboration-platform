import type { ElementType } from 'react'
import {
  AlertCircle,
  ArrowUp,
  Minus,
  Flag,
  Circle,
  Clock,
  CircleDot,
  CheckCircle2,
  X,
} from 'lucide-react'
import type { TaskPriority, TaskStatus } from '@/types'

export const PRIORITY_ORDER: TaskPriority[] = ['URGENT', 'HIGH', 'MEDIUM', 'LOW']
export const STATUS_ORDER: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE', 'CANCELLED']
export const BOARD_STATUS_ORDER: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE']

export interface TaskMetaEntry {
  label: string
  color: string
  bg: string
  icon: ElementType
}

export const PRIORITY_CONFIG: Record<TaskPriority, TaskMetaEntry> = {
  URGENT: { label: 'Urgent', color: 'var(--error)',           bg: 'var(--error-subtle)',       icon: AlertCircle },
  HIGH:   { label: 'High',   color: 'var(--priority-high)',   bg: 'rgba(249, 115, 22, 0.12)',  icon: ArrowUp },
  MEDIUM: { label: 'Medium', color: 'var(--priority-medium)', bg: 'var(--surface-active)',     icon: Minus },
  LOW:    { label: 'Low',    color: 'var(--priority-low)',    bg: 'var(--surface-hover)',      icon: Flag },
}

export const STATUS_CONFIG: Record<TaskStatus, TaskMetaEntry> = {
  TODO:        { label: 'To Do',       color: 'var(--text-secondary)',  bg: 'var(--surface-active)',    icon: Circle },
  IN_PROGRESS: { label: 'In Progress', color: 'var(--accent-text)',     bg: 'var(--accent-ghost)',      icon: Clock },
  IN_REVIEW:   { label: 'In Review',   color: 'var(--status-review)',   bg: 'var(--status-review-bg)',  icon: CircleDot },
  DONE:        { label: 'Done',        color: 'var(--success)',         bg: 'var(--success-subtle)',    icon: CheckCircle2 },
  CANCELLED:   { label: 'Cancelled',   color: 'var(--text-disabled)',   bg: 'var(--surface-hover)',     icon: X },
}
