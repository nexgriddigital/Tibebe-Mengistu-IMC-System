import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  FileText,
  Paperclip,
  Plus,
  Search,
  Send,
  Shield,
  X,
} from 'lucide-react';
import { apiFetch, readFileAsDataUrl } from '../../lib/api.ts';
import { ROLE_LABELS, canMessageUser, isAdminRole } from '../../shared/rules.ts';
import type { ChatMessage, ConversationSummary, UserRecord } from '../../shared/types.ts';
import { Avatar, EmptyState, Modal } from '../ui/Primitives.tsx';

export function CommunicationsModule({
  currentUser,
  onlineUserIds,
  incomingMessage,
  incomingReadReceipt,
}: {
  currentUser: UserRecord;
  onlineUserIds: string[];
  incomingMessage: ChatMessage | null;
  incomingReadReceipt: { conversationId: string; readerId: string; readAt: string } | null;
}) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [employeeToEmployeeEnabled, setEmployeeToEmployeeEnabled] = useState(true);
  const [oversightMode, setOversightMode] = useState(false);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [attachment, setAttachment] = useState<{
    fileName: string;
    fileType: string;
    dataUrl: string;
  } | null>(null);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [directoryUsers, setDirectoryUsers] = useState<UserRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isAdmin = isAdminRole(currentUser.role);

  async function loadConversations(oversight = oversightMode) {
    try {
      const res = await apiFetch<{
        conversations: ConversationSummary[];
        employeeToEmployeeEnabled: boolean;
      }>(`/api/conversations${oversight ? '?oversight=1' : ''}`);
      setConversations(res.conversations);
      setEmployeeToEmployeeEnabled(res.employeeToEmployeeEnabled);
      if (!selectedConvId && res.conversations.length > 0) {
        setSelectedConvId(res.conversations[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load conversations.');
    }
  }

  async function loadMessages(convId: string) {
    try {
      const res = await apiFetch<{ messages: ChatMessage[] }>(`/api/conversations/${convId}/messages`);
      setMessages(res.messages);
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c))
      );
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load messages.');
    }
  }

  useEffect(() => {
    void loadConversations(oversightMode);
  }, [oversightMode]);

  useEffect(() => {
    if (selectedConvId) {
      void loadMessages(selectedConvId);
    } else {
      setMessages([]);
    }
  }, [selectedConvId]);

  useEffect(() => {
    if (!incomingMessage) return;
    if (incomingMessage.conversationId === selectedConvId) {
      setMessages((prev) =>
        prev.some((m) => m.id === incomingMessage.id) ? prev : [...prev, incomingMessage]
      );
      void apiFetch(`/api/conversations/${selectedConvId}/messages`).catch(() => {});
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    }
    void loadConversations(oversightMode);
  }, [incomingMessage]);

  useEffect(() => {
    if (!incomingReadReceipt) return;
    if (incomingReadReceipt.conversationId === selectedConvId) {
      setMessages((prev) =>
        prev.map((m) =>
          m.readByUserIds.includes(incomingReadReceipt.readerId)
            ? m
            : { ...m, readByUserIds: [...m.readByUserIds, incomingReadReceipt.readerId] }
        )
      );
    }
  }, [incomingReadReceipt, selectedConvId]);

  async function openNewChatModal() {
    setNewChatOpen(true);
    try {
      const res = await apiFetch<{ users: UserRecord[] }>(
        `/api/users${currentUser.role === 'tech_advisor' ? '?includeHidden=1' : ''}`
      );
      setDirectoryUsers(
        res.users.filter(
          (u) =>
            u.id !== currentUser.id &&
            u.isActive &&
            canMessageUser({
              senderRole: currentUser.role,
              recipientRole: u.role,
              employeeToEmployeeEnabled,
            })
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load contacts.');
    }
  }

  async function startConversationWith(recipientId: string) {
    try {
      const res = await apiFetch<{ conversationId: string }>('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({ recipientId }),
      });
      setNewChatOpen(false);
      setOversightMode(false);
      await loadConversations(false);
      setSelectedConvId(res.conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start conversation.');
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = await readFileAsDataUrl(file);
      setAttachment(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    }
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedConvId) return;
    if (!draft.trim() && !attachment) return;
    setSending(true);
    setError(null);
    try {
      const res = await apiFetch<{ message: ChatMessage }>(
        `/api/conversations/${selectedConvId}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            body: draft,
            attachmentName: attachment?.fileName ?? null,
            attachmentType: attachment?.fileType ?? null,
            attachmentDataUrl: attachment?.dataUrl ?? null,
          }),
        }
      );
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      setDraft('');
      setAttachment(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      void loadConversations(oversightMode);
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  const onlineSet = useMemo(() => new Set(onlineUserIds), [onlineUserIds]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => {
      const names = c.participants.map((p) => p.fullName.toLowerCase()).join(' ');
      const last = c.lastMessage?.body.toLowerCase() ?? '';
      return names.includes(q) || last.includes(q);
    });
  }, [conversations, searchQuery]);

  const activeConv = conversations.find((c) => c.id === selectedConvId) ?? null;
  const activePartners =
    activeConv?.participants.filter((p) => p.id !== currentUser.id) ?? activeConv?.participants ?? [];
  const isParticipantInActive =
    activeConv?.participants.some((p) => p.id === currentUser.id) ?? false;

  return (
    <div className="space-y-4">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[620px]">
        {/* Conversation List Column */}
        <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col">
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Firm Communications</h2>
              <button
                type="button"
                onClick={openNewChatModal}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Message</span>
              </button>
            </div>

            {isAdmin && (
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setOversightMode(false)}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    !oversightMode ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  My Inbox
                </button>
                <button
                  type="button"
                  onClick={() => setOversightMode(true)}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center justify-center gap-1 ${
                    oversightMode ? 'bg-emerald-900 text-white shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <Shield className="w-3 h-3" />
                  <span>Oversight</span>
                </button>
              </div>
            )}

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search conversations..."
                aria-label="Search conversations"
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredConversations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No conversations match your filter.
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const others = conv.participants.filter((p) => p.id !== currentUser.id);
                const display = others[0] ?? conv.participants[0];
                const title =
                  oversightMode && others.length > 1
                    ? conv.participants.map((p) => p.fullName).join(' ↔ ')
                    : display?.fullName ?? 'Conversation';
                const active = conv.id === selectedConvId;
                const isOnline = display ? onlineSet.has(display.id) : false;

                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => setSelectedConvId(conv.id)}
                    className={`w-full text-left p-3.5 flex items-start gap-3 transition-colors ${
                      active ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <Avatar
                      name={display?.fullName || 'User'}
                      src={display?.avatarUrl}
                      size="md"
                      isOnline={isOnline}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {title}
                        </span>
                        {conv.unreadCount > 0 && (
                          <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-emerald-900 text-white rounded">
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {display ? `${ROLE_LABELS[display.role]} · ${display.jobTitle}` : ''}
                      </div>
                      <div className="mt-1 text-xs text-slate-600 truncate">
                        {conv.lastMessage ? conv.lastMessage.body : 'No messages yet'}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Thread Viewport */}
        <div className="lg:col-span-8 flex flex-col bg-slate-50/40">
          {!activeConv ? (
            <div className="flex-1 flex items-center justify-center p-8">
              <EmptyState
                title="Select or start a conversation"
                description="Communicate securely with the Principal, Receptionist, and authorized colleagues with live read receipts and attachments."
                actionLabel="Start New Message"
                onAction={openNewChatModal}
              />
            </div>
          ) : (
            <>
              <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    name={activePartners[0]?.fullName || 'User'}
                    src={activePartners[0]?.avatarUrl}
                    size="sm"
                    isOnline={activePartners[0] ? onlineSet.has(activePartners[0].id) : false}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {activePartners.map((p) => p.fullName).join(', ')}
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {activePartners[0]
                        ? `${ROLE_LABELS[activePartners[0].role]} · ${activePartners[0].jobTitle}`
                        : ''}
                    </div>
                  </div>
                </div>
                {!isParticipantInActive && oversightMode && (
                  <span className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md">
                    Read-Only Oversight View
                  </span>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4 max-h-[460px]">
                {messages.map((m) => {
                  const isMine = m.senderId === currentUser.id;
                  const seenByOther = m.readByUserIds.length > 0;
                  const isImage = m.attachmentType?.startsWith('image/');

                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div className="text-[11px] text-slate-500 mb-1">
                        {m.senderName} · {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </div>
                      <div
                        className={`max-w-[80%] rounded-xl px-4 py-2.5 text-sm border ${
                          isMine
                            ? 'bg-emerald-900 text-white border-emerald-900'
                            : 'bg-white text-slate-900 border-slate-200'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{m.body}</p>
                        {m.attachmentDataUrl && (
                          <div className="mt-2 pt-2 border-t border-white/15">
                            {isImage ? (
                              <img
                                src={m.attachmentDataUrl}
                                alt={m.attachmentName || 'Attachment'}
                                className="max-h-48 rounded-lg border border-slate-200 bg-white"
                              />
                            ) : (
                              <a
                                href={m.attachmentDataUrl}
                                download={m.attachmentName || 'attachment'}
                                className={`inline-flex items-center gap-1.5 text-xs underline ${
                                  isMine ? 'text-emerald-100' : 'text-emerald-800'
                                }`}
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>{m.attachmentName || 'Download attachment'}</span>
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                      {isMine && (
                        <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-500">
                          {seenByOther ? (
                            <>
                              <CheckCheck className="w-3.5 h-3.5 text-emerald-700" />
                              <span>Seen</span>
                            </>
                          ) : (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Sent</span>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {isParticipantInActive && (
                <form
                  onSubmit={handleSendMessage}
                  className="p-4 bg-white border-t border-slate-200 space-y-2"
                >
                  {attachment && (
                    <div className="flex items-center justify-between px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
                      <span className="truncate">Attached: {attachment.fileName}</span>
                      <button
                        type="button"
                        onClick={() => setAttachment(null)}
                        aria-label="Remove attachment"
                        className="p-0.5 hover:text-rose-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,.pdf,.txt"
                      onChange={handleFileSelect}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Attach file"
                      className="p-2.5 text-slate-500 hover:text-emerald-900 hover:bg-slate-100 rounded-lg border border-slate-200"
                    >
                      <Paperclip className="w-4 h-4" />
                    </button>
                    <input
                      type="text"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="Write a message..."
                      aria-label="Message input"
                      className="flex-1 px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    />
                    <button
                      type="submit"
                      disabled={sending || (!draft.trim() && !attachment)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Send className="w-4 h-4" />
                      <span>Send</span>
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>

      <Modal
        open={newChatOpen}
        title="Start Internal Conversation"
        subtitle="Select a firm member to open a direct message thread"
        onClose={() => setNewChatOpen(false)}
      >
        <div className="space-y-2 max-h-80 overflow-y-auto">
          {directoryUsers.length === 0 ? (
            <div className="text-sm text-slate-500 py-6 text-center">
              No eligible recipients available.
            </div>
          ) : (
            directoryUsers.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => startConversationWith(u.id)}
                className="w-full text-left p-3 border border-slate-200 rounded-lg hover:border-emerald-300 hover:bg-emerald-50/40 flex items-center gap-3 transition-colors"
              >
                <Avatar
                  name={u.fullName}
                  src={u.avatarUrl}
                  size="sm"
                  isOnline={onlineSet.has(u.id)}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-slate-900 truncate">{u.fullName}</div>
                  <div className="text-xs text-slate-500 truncate">
                    {ROLE_LABELS[u.role]} · {u.department} · {u.jobTitle}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}
