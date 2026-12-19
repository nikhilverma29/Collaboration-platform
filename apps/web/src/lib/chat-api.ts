import api from './api'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ChannelMember {
  user: { id: string; displayName: string; avatarUrl?: string | null }
}

export interface Channel {
  id: string
  workspaceId: string
  name: string | null
  description?: string | null
  type: 'PUBLIC' | 'PRIVATE' | 'DIRECT'
  isArchived: boolean
  createdById: string
  createdAt: string
  updatedAt: string
  members: ChannelMember[]
  _count?: { messages: number }
}

export interface MessageReaction {
  id: string
  emoji: string
  user: { id: string; displayName: string }
}

export interface UploadedChatFile {
  id: string
  name: string
  size: number
  mimeType: string
  storagePath?: string
}

export interface ChatMessageReplyPreview {
  createdAt: string
  author: { id: string; displayName: string; avatarUrl?: string | null }
}

export interface ChatMessage {
  id: string
  workspaceId: string
  channelId: string
  authorId: string
  author: { id: string; displayName: string; avatarUrl?: string | null }
  content: string
  parentId?: string | null
  isEdited: boolean
  isDeleted: boolean
  fileId?: string | null
  file?: { id: string; name: string; size: number; mimeType: string } | null
  reactions: MessageReaction[]
  _count?: { replies: number }
  replies?: ChatMessageReplyPreview[]
  createdAt: string
  updatedAt: string
}

// ---------------------------------------------------------------------------
// Channels API
// ---------------------------------------------------------------------------

export const channelsApi = {
  list: async (): Promise<Channel[]> => {
    const res = await api.get('/channels')
    return res.data.data
  },

  create: async (data: { name: string; description?: string; type: 'PUBLIC' | 'PRIVATE' }): Promise<Channel> => {
    const res = await api.post('/channels', data)
    return res.data.data
  },

  update: async (
    channelId: string,
    data: { name?: string; description?: string | null }
  ): Promise<Channel> => {
    const payload: { name?: string; description?: string } = {}
    if (data.name !== undefined) payload.name = data.name
    if (data.description !== undefined) payload.description = data.description ?? ''
    const res = await api.put(`/channels/${channelId}`, payload)
    return res.data.data
  },

  markRead: async (channelId: string, messageId: string): Promise<void> => {
    await api.post(`/channels/${channelId}/read`, { messageId })
  },

  getUnreadCount: async (channelId: string): Promise<number> => {
    const res = await api.get(`/channels/${channelId}/unread-count`)
    return res.data.data?.unreadCount ?? 0
  },

  createDM: async (targetUserId: string): Promise<Channel> => {
    const res = await api.post('/channels/dm', { targetUserId })
    return res.data.data
  },
}

// ---------------------------------------------------------------------------
// Messages API
// ---------------------------------------------------------------------------

export const messagesApi = {
  list: async (channelId: string, limit = 50, before?: string): Promise<ChatMessage[]> => {
    const params: Record<string, any> = { channelId, limit }
    if (before) params.before = before
    const res = await api.get('/messages', { params })
    return res.data.data
  },

  send: async (data: {
    channelId: string
    content: string
    parentId?: string | null
    fileId?: string | null
  }): Promise<ChatMessage> => {
    const res = await api.post('/messages', data)
    return res.data.data
  },

  edit: async (messageId: string, content: string): Promise<ChatMessage> => {
    const res = await api.put(`/messages/${messageId}`, { content })
    return res.data.data
  },

  delete: async (messageId: string): Promise<void> => {
    await api.delete(`/messages/${messageId}`)
  },

  listReplies: async (messageId: string): Promise<ChatMessage[]> => {
    const res = await api.get(`/messages/${messageId}/replies`)
    return res.data.data
  },

  toggleReaction: async (
    messageId: string,
    emoji: string
  ): Promise<{ action: string; emoji: string; message?: ChatMessage }> => {
    const res = await api.post(`/messages/${messageId}/reactions`, { emoji })
    return res.data.data
  },

  typingStart: async (channelId: string): Promise<void> => {
    await api.post('/messages/typing/start', { channelId }).catch(() => {})
  },

  typingStop: async (channelId: string): Promise<void> => {
    await api.post('/messages/typing/stop', { channelId }).catch(() => {})
  },
}

// ---------------------------------------------------------------------------
// Chat File Storage API
// ---------------------------------------------------------------------------

export const chatStorageApi = {
  requestUploadUrl: async (fileName: string): Promise<{ signedUrl: string; storagePath: string }> => {
    const res = await api.post('/storage/files/upload-url', { fileName })
    return res.data.data
  },

  uploadToSignedUrl: async (signedUrl: string, file: File): Promise<void> => {
    const contentType = file.type || 'application/octet-stream'
    const res = await fetch(signedUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
      },
      body: file,
    })
    if (!res.ok) {
      throw new Error(`Upload failed (HTTP ${res.status})`)
    }
  },

  registerFile: async (data: {
    name: string
    size: number
    mimeType: string
    storagePath: string
  }): Promise<UploadedChatFile> => {
    const res = await api.post('/storage/files/register', data)
    return res.data.data
  },

  uploadFile: async (file: File): Promise<UploadedChatFile> => {
    if (file.size <= 0) {
      throw new Error('Empty files (0 bytes) cannot be attached.')
    }
    const safeName = (file.name || 'attachment').slice(0, 255)
    const mimeType = file.type || 'application/octet-stream'
    const { signedUrl, storagePath } = await chatStorageApi.requestUploadUrl(safeName)
    await chatStorageApi.uploadToSignedUrl(signedUrl, file)
    return chatStorageApi.registerFile({
      name: safeName,
      size: file.size,
      mimeType,
      storagePath,
    })
  },

  getDownloadUrl: async (fileId: string): Promise<{ downloadUrl: string; file: UploadedChatFile }> => {
    const res = await api.get(`/storage/files/${fileId}/download-url`)
    return res.data.data
  },
}
