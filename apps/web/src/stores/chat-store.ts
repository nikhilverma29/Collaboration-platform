import { create } from 'zustand'
import { channelsApi, messagesApi } from '@/lib/chat-api'
import type { Channel, ChatMessage, ChatMessageReplyPreview } from '@/lib/chat-api'
import { getSocket, connectSocket } from '@/lib/socket'
import { useAuthStore } from '@/stores/auth-store'

// Track reply IDs already reflected in a parent's _count.replies so live socket
// events + optimistic sendReply never double-increment when the thread is closed.
const countedReplyIds = new Set<string>()

function mergeUniqueMessages(older: ChatMessage[], newer: ChatMessage[]): ChatMessage[] {
  const seen = new Set<string>()
  const merged: ChatMessage[] = []
  for (const m of older) {
    if (!seen.has(m.id)) {
      seen.add(m.id)
      merged.push(m)
    }
  }
  for (const m of newer) {
    if (!seen.has(m.id)) {
      seen.add(m.id)
      merged.push(m)
    }
  }
  return merged
}

function patchParentReplyCount(
  messagesByChannel: Record<string, ChatMessage[]>,
  channelId: string,
  parentId: string,
  updater: (currentCount: number) => number,
  latestReply?: ChatMessageReplyPreview
): Record<string, ChatMessage[]> {
  const list = messagesByChannel[channelId]
  if (!list || !list.some((m) => m.id === parentId)) {
    return messagesByChannel
  }
  return {
    ...messagesByChannel,
    [channelId]: list.map((m) =>
      m.id === parentId
        ? {
            ...m,
            _count: {
              ...m._count,
              replies: Math.max(0, updater(m._count?.replies ?? 0)),
            },
            ...(latestReply ? { replies: [latestReply] } : {}),
          }
        : m
    ),
  }
}

function mapMessageByIdInState(
  messagesByChannel: Record<string, ChatMessage[]>,
  repliesByParentId: Record<string, ChatMessage[]>,
  targetId: string,
  channelId: string | undefined,
  transform: (msg: ChatMessage) => ChatMessage
): {
  messagesByChannel: Record<string, ChatMessage[]>
  repliesByParentId: Record<string, ChatMessage[]>
} {
  let nextMessagesByChannel = messagesByChannel
  if (channelId && messagesByChannel[channelId]) {
    if (messagesByChannel[channelId].some((m) => m.id === targetId)) {
      nextMessagesByChannel = {
        ...messagesByChannel,
        [channelId]: messagesByChannel[channelId].map((m) =>
          m.id === targetId ? transform(m) : m
        ),
      }
    }
  } else {
    const patched: Record<string, ChatMessage[]> = {}
    let changed = false
    for (const [cid, list] of Object.entries(messagesByChannel)) {
      if (list.some((m) => m.id === targetId)) {
        changed = true
        patched[cid] = list.map((m) => (m.id === targetId ? transform(m) : m))
      } else {
        patched[cid] = list
      }
    }
    if (changed) nextMessagesByChannel = patched
  }

  const nextRepliesByParentId: Record<string, ChatMessage[]> = {}
  let repliesChanged = false
  for (const [parentId, list] of Object.entries(repliesByParentId)) {
    if (list.some((r) => r.id === targetId)) {
      repliesChanged = true
      nextRepliesByParentId[parentId] = list.map((r) =>
        r.id === targetId ? transform(r) : r
      )
    } else {
      nextRepliesByParentId[parentId] = list
    }
  }

  return {
    messagesByChannel: nextMessagesByChannel,
    repliesByParentId: repliesChanged ? nextRepliesByParentId : repliesByParentId,
  }
}

function applyOptimisticReaction(
  msg: ChatMessage,
  emoji: string,
  action: string,
  user: { id: string; displayName: string }
): ChatMessage {
  const existing = msg.reactions ?? []
  if (action === 'removed') {
    return {
      ...msg,
      reactions: existing.filter((r) => !(r.emoji === emoji && r.user?.id === user.id)),
    }
  }
  const alreadyPresent = existing.some((r) => r.emoji === emoji && r.user?.id === user.id)
  if (alreadyPresent) return msg
  return {
    ...msg,
    reactions: [
      ...existing,
      {
        id: `optimistic-${user.id}-${emoji}-${Date.now()}`,
        emoji,
        user: { id: user.id, displayName: user.displayName },
      },
    ],
  }
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

interface ChatState {
  channels:            Channel[]
  channelsLoading:     boolean
  channelsError:       string | null

  activeChannelId:     string | null
  messagesByChannel:   Record<string, ChatMessage[]>
  messagesLoading:     boolean

  activeThreadParentId: string | null
  repliesByParentId:    Record<string, ChatMessage[]>
  repliesLoading:       Record<string, boolean>

  typingUsers:         Record<string, string[]>
  unreadCounts:        Record<string, number>
  unreadCutoffs:       Record<string, string>
  pendingUnreadCounts: Record<string, number>
  showCreateChannel:   boolean
  isRealtimeConnected: boolean

  // Actions
  fetchChannels:        () => Promise<void>
  setActiveChannel:     (channelId: string) => Promise<void>
  fetchMessages:        (channelId: string, before?: string) => Promise<void>
  sendMessage:          (channelId: string, content: string, fileId?: string | null) => Promise<void>
  openThread:           (messageId: string) => Promise<void>
  closeThread:          () => void
  sendReply:            (channelId: string, parentId: string, content: string, fileId?: string | null) => Promise<void>
  editMessage:          (messageId: string, channelId: string, content: string) => Promise<void>
  deleteMessage:        (messageId: string, channelId: string) => Promise<void>
  toggleReaction:       (messageId: string, channelId: string, emoji: string) => Promise<void>
  createChannel:              (data: { name: string; description?: string; type: 'PUBLIC' | 'PRIVATE' }) => Promise<Channel>
  updateChannelDescription:   (channelId: string, description: string | null) => Promise<void>
  createDM:                   (targetUserId: string) => Promise<Channel>
  addIncomingMessage:   (msg: ChatMessage) => void
  clearUnreadCutoff:    (channelId: string) => void
  setTyping:            (channelId: string, displayName: string, isTyping: boolean) => void
  connectRealtime:      () => void
  setShowCreateChannel: (v: boolean) => void
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export const useChatStore = create<ChatState>((set, get) => ({
  channels:             [],
  channelsLoading:      false,
  channelsError:        null,
  activeChannelId:      null,
  messagesByChannel:    {},
  messagesLoading:      false,
  activeThreadParentId: null,
  repliesByParentId:    {},
  repliesLoading:       {},
  typingUsers:          {},
  unreadCounts:         {},
  unreadCutoffs:        {},
  pendingUnreadCounts:  {},
  showCreateChannel:    false,
  isRealtimeConnected:  false,

  // ── UI state ─────────────────────────────────────────────────────────────

  setShowCreateChannel: (v) => set({ showCreateChannel: v }),

  clearUnreadCutoff: (channelId) =>
    set((s) => {
      if (!(channelId in s.unreadCutoffs)) return s
      const next = { ...s.unreadCutoffs }
      delete next[channelId]
      return { unreadCutoffs: next }
    }),

  // ── Channels ─────────────────────────────────────────────────────────────

  fetchChannels: async () => {
    if (get().channelsLoading) return
    set({ channelsLoading: true, channelsError: null })
    try {
      const channels = await channelsApi.list()
      set({ channels, channelsLoading: false, channelsError: null })

      // Hydrate initial unread counts for non-active workspace channels
      const currentActive = get().activeChannelId
      const targets = channels.filter((c) => c.id !== currentActive)
      if (targets.length > 0) {
        const results = await Promise.allSettled(
          targets.map(async (c) => ({
            id: c.id,
            count: await channelsApi.getUnreadCount(c.id),
          }))
        )
        set((s) => {
          const nextUnread = { ...s.unreadCounts }
          let changed = false
          for (const res of results) {
            if (res.status === 'fulfilled' && res.value.id !== s.activeChannelId) {
              if (nextUnread[res.value.id] !== res.value.count) {
                nextUnread[res.value.id] = res.value.count
                changed = true
              }
            }
          }
          return changed ? { unreadCounts: nextUnread } : s
        })
      }
    } catch (e: any) {
      set((s) => ({
        channelsLoading: false,
        channelsError: e?.response?.data?.error ?? 'Failed to load channels',
        channels: s.channels.length > 0 ? s.channels : s.channels,
      }))
    }
  },

  setActiveChannel: async (channelId) => {
    const socket = getSocket()
    if (socket?.connected) {
      socket.emit('channel:join', channelId)
    }

    const state = get()
    if (state.activeChannelId === channelId && state.messagesByChannel[channelId]) {
      return
    }

    const prevChannelId = state.activeChannelId
    const existingMsgs = state.messagesByChannel[channelId]
    const currentUnread = state.unreadCounts[channelId] ?? 0
    const keepThread =
      Boolean(state.activeThreadParentId) &&
      Boolean(existingMsgs?.some((m) => m.id === state.activeThreadParentId))

    set((s) => {
      const nextCutoffs = { ...s.unreadCutoffs }
      if (prevChannelId && prevChannelId !== channelId) {
        delete nextCutoffs[prevChannelId]
      }

      const nextPending = { ...s.pendingUnreadCounts }
      if (existingMsgs && existingMsgs.length > 0) {
        if (currentUnread > 0) {
          const firstUnreadIdx = Math.max(0, existingMsgs.length - currentUnread)
          const cutoffMsg = existingMsgs[firstUnreadIdx]
          if (cutoffMsg) nextCutoffs[channelId] = cutoffMsg.id
        } else {
          delete nextCutoffs[channelId]
        }
        delete nextPending[channelId]
      } else if (currentUnread > 0) {
        nextPending[channelId] = currentUnread
      }

      const nextUnread =
        (s.unreadCounts[channelId] ?? 0) > 0
          ? { ...s.unreadCounts, [channelId]: 0 }
          : s.unreadCounts

      return {
        activeChannelId: channelId,
        activeThreadParentId: keepThread ? s.activeThreadParentId : null,
        unreadCounts: nextUnread,
        unreadCutoffs: nextCutoffs,
        pendingUnreadCounts: nextPending,
      }
    })

    if (existingMsgs && existingMsgs.length > 0) {
      const lastTopLevel = existingMsgs[existingMsgs.length - 1]
      if (lastTopLevel) {
        channelsApi.markRead(channelId, lastTopLevel.id).catch(() => {})
      }
    } else {
      await get().fetchMessages(channelId)
    }
  },

  fetchMessages: async (channelId, before) => {
    set({ messagesLoading: true })
    try {
      const rawMsgs = await messagesApi.list(channelId, 50, before)
      const topLevel = rawMsgs.filter((m) => !m.parentId)

      let latestToMarkRead: string | null = null
      set((s) => {
        const existing = s.messagesByChannel[channelId] ?? []
        const merged = before
          ? mergeUniqueMessages(topLevel, existing)
          : topLevel

        const nextCutoffs = { ...s.unreadCutoffs }
        const nextPending = { ...s.pendingUnreadCounts }
        const pendingUnread = s.pendingUnreadCounts[channelId] ?? 0

        if (!before && s.activeChannelId === channelId && merged.length > 0) {
          if (pendingUnread > 0) {
            const firstUnreadIdx = Math.max(0, merged.length - pendingUnread)
            const cutoffMsg = merged[firstUnreadIdx]
            if (cutoffMsg) nextCutoffs[channelId] = cutoffMsg.id
          }
          delete nextPending[channelId]
          latestToMarkRead = merged[merged.length - 1]?.id ?? null
        }

        return {
          messagesLoading: false,
          messagesByChannel: {
            ...s.messagesByChannel,
            [channelId]: merged,
          },
          unreadCutoffs: nextCutoffs,
          pendingUnreadCounts: nextPending,
        }
      })

      if (latestToMarkRead) {
        channelsApi.markRead(channelId, latestToMarkRead).catch(() => {})
      }
    } catch {
      set({ messagesLoading: false })
    }
  },

  // ── Threads ──────────────────────────────────────────────────────────────

  openThread: async (messageId) => {
    set((s) => ({
      activeThreadParentId: messageId,
      repliesByParentId: {
        ...s.repliesByParentId,
        [messageId]: s.repliesByParentId[messageId] ?? [],
      },
      repliesLoading: {
        ...s.repliesLoading,
        [messageId]: true,
      },
    }))

    try {
      const fetched = await messagesApi.listReplies(messageId)
      for (const reply of fetched) {
        countedReplyIds.add(reply.id)
      }
      set((s) => {
        const optimisticOrLive = s.repliesByParentId[messageId] ?? []
        const mergedReplies = mergeUniqueMessages(fetched, optimisticOrLive)
        let nextMessagesByChannel = s.messagesByChannel
        const channelId = mergedReplies[0]?.channelId ?? fetched[0]?.channelId
        const latestReplyMsg = mergedReplies[mergedReplies.length - 1]
        if (channelId) {
          nextMessagesByChannel = patchParentReplyCount(
            nextMessagesByChannel,
            channelId,
            messageId,
            () => mergedReplies.length,
            latestReplyMsg
              ? { createdAt: latestReplyMsg.createdAt, author: latestReplyMsg.author }
              : undefined
          )
        }
        return {
          repliesByParentId: {
            ...s.repliesByParentId,
            [messageId]: mergedReplies,
          },
          repliesLoading: {
            ...s.repliesLoading,
            [messageId]: false,
          },
          messagesByChannel: nextMessagesByChannel,
        }
      })
    } catch {
      set((s) => ({
        repliesLoading: {
          ...s.repliesLoading,
          [messageId]: false,
        },
      }))
    }
  },

  closeThread: () => set({ activeThreadParentId: null }),

  sendReply: async (channelId, parentId, content, fileId) => {
    const reply = await messagesApi.send({
      channelId,
      parentId,
      content,
      ...(fileId ? { fileId } : {}),
    })
    get().addIncomingMessage(reply)
  },

  // ── Messages ──────────────────────────────────────────────────────────────

  sendMessage: async (channelId, content, fileId) => {
    const msg = await messagesApi.send({
      channelId,
      content,
      ...(fileId ? { fileId } : {}),
    })
    get().addIncomingMessage(msg)
  },

  editMessage: async (messageId, channelId, content) => {
    const updated = await messagesApi.edit(messageId, content)
    set((s) =>
      mapMessageByIdInState(
        s.messagesByChannel,
        s.repliesByParentId,
        messageId,
        updated.channelId ?? channelId,
        () => updated
      )
    )
  },

  deleteMessage: async (messageId, channelId) => {
    await messagesApi.delete(messageId)
    set((s) =>
      mapMessageByIdInState(
        s.messagesByChannel,
        s.repliesByParentId,
        messageId,
        channelId,
        (m) => ({ ...m, isDeleted: true, content: '[This message was deleted]' })
      )
    )
  },

  toggleReaction: async (messageId, channelId, emoji) => {
    const res = await messagesApi.toggleReaction(messageId, emoji)
    if (res && res.message?.id) {
      const updated = res.message
      set((s) =>
        mapMessageByIdInState(
          s.messagesByChannel,
          s.repliesByParentId,
          updated.id,
          updated.channelId,
          () => updated
        )
      )
      return
    }

    const currentUser = useAuthStore.getState().user
    if (!currentUser) return

    set((s) =>
      mapMessageByIdInState(
        s.messagesByChannel,
        s.repliesByParentId,
        messageId,
        channelId,
        (m) =>
          applyOptimisticReaction(m, emoji, res.action, {
            id: currentUser.id,
            displayName: currentUser.displayName,
          })
      )
    )
  },

  createChannel: async (data) => {
    const channel = await channelsApi.create(data)
    const socket = getSocket()
    if (socket?.connected) {
      socket.emit('channel:join', channel.id)
    }
    set((s) => {
      if (s.channels.some((c) => c.id === channel.id)) return s
      return { channels: [channel, ...s.channels] }
    })
    await get().setActiveChannel(channel.id)
    return channel
  },

  updateChannelDescription: async (channelId, description) => {
    const updated = await channelsApi.update(channelId, {
      description: description ?? '',
    })
    set((s) => ({
      channels: s.channels.map((ch) =>
        ch.id === channelId
          ? { ...ch, description: updated.description ?? '' }
          : ch
      ),
    }))
  },

  createDM: async (targetUserId: string) => {
    const dm = await channelsApi.createDM(targetUserId)
    const socket = getSocket()
    if (socket?.connected) {
      socket.emit('channel:join', dm.id)
    }
    set((s) => {
      if (s.channels.some((c) => c.id === dm.id)) return s
      return { channels: [dm, ...s.channels] }
    })
    await get().setActiveChannel(dm.id)
    return dm
  },

  addIncomingMessage: (msg) => {
    // Thread reply — never append into top-level channel stream
    if (msg.parentId) {
      const parentId = msg.parentId
      set((s) => {
        const existingReplies = s.repliesByParentId[parentId]
        const inReplies = existingReplies?.some((r) => r.id === msg.id) ?? false
        const alreadyCounted = inReplies || countedReplyIds.has(msg.id)
        countedReplyIds.add(msg.id)

        const nextRepliesByParentId =
          existingReplies !== undefined && !inReplies
            ? {
                ...s.repliesByParentId,
                [parentId]: [...existingReplies, msg],
              }
            : s.repliesByParentId

        const latestReply: ChatMessageReplyPreview = {
          createdAt: msg.createdAt,
          author: msg.author,
        }
        const nextMessagesByChannel = alreadyCounted
          ? patchParentReplyCount(s.messagesByChannel, msg.channelId, parentId, (n) => n, latestReply)
          : patchParentReplyCount(s.messagesByChannel, msg.channelId, parentId, (n) => n + 1, latestReply)

        if (
          nextRepliesByParentId === s.repliesByParentId &&
          nextMessagesByChannel === s.messagesByChannel
        ) {
          return s
        }

        return {
          repliesByParentId: nextRepliesByParentId,
          messagesByChannel: nextMessagesByChannel,
        }
      })
      return
    }

    // Top-level message
    set((s) => {
      const existing = s.messagesByChannel[msg.channelId] ?? []
      if (existing.some((m) => m.id === msg.id)) return s
      const updated = [...existing, msg]
      const unread =
        msg.channelId !== s.activeChannelId
          ? { ...s.unreadCounts, [msg.channelId]: (s.unreadCounts[msg.channelId] ?? 0) + 1 }
          : s.unreadCounts
      return {
        messagesByChannel: { ...s.messagesByChannel, [msg.channelId]: updated },
        unreadCounts: unread,
      }
    })
  },

  setTyping: (channelId, displayName, isTyping) => {
    set((s) => {
      const curr = s.typingUsers[channelId] ?? []
      const next = isTyping
        ? curr.includes(displayName) ? curr : [...curr, displayName]
        : curr.filter((n) => n !== displayName)
      return { typingUsers: { ...s.typingUsers, [channelId]: next } }
    })
  },

  // ── Real-time ─────────────────────────────────────────────────────────────

  connectRealtime: () => {
    if (get().isRealtimeConnected) return
    set({ isRealtimeConnected: true })

    const socket = getSocket()
    connectSocket()

    socket.off('message:sent')
    socket.off('message:updated')
    socket.off('message:deleted')
    socket.off('typing:start')
    socket.off('typing:stop')
    socket.off('channel:created')
    socket.off('channel:updated')

    socket.on('message:sent', (payload: { data: ChatMessage }) => {
      if (!payload?.data?.id) return
      get().addIncomingMessage(payload.data)
    })

    socket.on(
      'message:updated',
      (payload: { data: ChatMessage | { type?: string; message?: ChatMessage } }) => {
        const raw = payload?.data
        const msg = (
          raw && typeof raw === 'object' && 'message' in raw ? raw.message : raw
        ) as ChatMessage | undefined
        if (!msg?.id) return

        set((s) =>
          mapMessageByIdInState(
            s.messagesByChannel,
            s.repliesByParentId,
            msg.id,
            msg.channelId,
            () => msg
          )
        )
      }
    )

    socket.on(
      'message:deleted',
      (payload: { data: { messageId?: string; id?: string; channelId?: string } }) => {
        const targetId = payload?.data?.messageId ?? payload?.data?.id
        const channelId = payload?.data?.channelId
        if (!targetId) return

        set((s) =>
          mapMessageByIdInState(
            s.messagesByChannel,
            s.repliesByParentId,
            targetId,
            channelId,
            (m) => ({ ...m, isDeleted: true, content: '[This message was deleted]' })
          )
        )
      }
    )

    // Backend sends: { actorId: userId, data: { channelId, userId } }
    socket.on('typing:start', (payload: any) => {
      try {
        const data = payload?.data ?? payload
        const channelId: string | undefined = data?.channelId
        const userId: string | undefined = data?.userId ?? payload?.actorId
        if (!channelId || !userId) return
        const channel = get().channels.find((c) => c?.id === channelId)
        const member = channel?.members?.find((m) => m?.user?.id === userId)
        const displayName = member?.user?.displayName ?? userId
        get().setTyping(channelId, displayName, true)
      } catch {/* never crash the store from a socket event */}
    })

    socket.on('typing:stop', (payload: any) => {
      try {
        const data = payload?.data ?? payload
        const channelId: string | undefined = data?.channelId
        const userId: string | undefined = data?.userId ?? payload?.actorId
        if (!channelId || !userId) return
        const channel = get().channels.find((c) => c?.id === channelId)
        const member = channel?.members?.find((m) => m?.user?.id === userId)
        const displayName = member?.user?.displayName ?? userId
        get().setTyping(channelId, displayName, false)
      } catch {/* never crash the store from a socket event */}
    })

    socket.on('channel:created', (payload: { data?: Channel } | Channel) => {
      const ch = (
        payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload
      ) as Channel | undefined
      if (!ch?.id) return

      if (socket.connected) {
        socket.emit('channel:join', ch.id)
      }

      set((s) => {
        if (s.channels.some((c) => c.id === ch.id)) return s
        return { channels: [...s.channels, ch] }
      })
    })

    socket.on(
      'channel:updated',
      (payload: { data?: Partial<Channel> & { id?: string; channelId?: string } }) => {
        const data = payload?.data
        if (!data?.id) return
        set((s) => ({
          channels: s.channels.map((ch) =>
            ch.id === data.id
              ? {
                  ...ch,
                  ...(data.name !== undefined ? { name: data.name } : {}),
                  ...(data.description !== undefined ? { description: data.description } : {}),
                }
              : ch
          ),
        }))
      }
    )
  },
}))
