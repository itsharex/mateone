import { useMemo } from 'react';
import { FileCode2, FileText, GitCompare, Sparkles, User } from 'lucide-react';
import { RichAnswerCard } from '../../components/RichAnswerCard';
import { parseUserDisplayParts } from '../workspace/workspaceTypes';
import { formatRelativeTime } from './inboxHelpers';

export interface InboxMessageItem {
  id: string;
  sessionId: string;
  seq: number;
  role: string;
  harnessKind: string | null;
  contentText: string | null;
  createdAt: number;
}

export function InboxMessageBubble({
  message,
  t,
  locale,
}: {
  message: InboxMessageItem;
  t: (key: string, params?: Record<string, string | number>) => string;
  locale: string;
}) {
  const isUser = message.role === 'user';
  const isAssistant = message.role === 'assistant';
  const raw = message.contentText ?? '';

  const parsedUser = useMemo(() => (isUser ? parseUserDisplayParts(raw) : null), [isUser, raw]);

  const roleLabel = isUser ? '你' : isAssistant ? 'AI 助手' : message.role;

  return (
    <div
      className="rounded-xl border p-3 text-xs transition-colors"
      style={{
        backgroundColor: isUser ? 'var(--mo-bg-elevated)' : 'var(--mo-bg-surface)',
        borderColor: 'var(--mo-border-default)',
      }}
    >
      <div
        className="mb-1.5 flex items-center justify-between gap-2 text-[10px]"
        style={{ color: 'var(--mo-fg-muted)' }}
      >
        <span className="inline-flex items-center gap-1.5 font-semibold">
          {isUser ? (
            <User className="h-3 w-3 opacity-75" />
          ) : isAssistant ? (
            <Sparkles className="h-3 w-3 text-blue-500" />
          ) : null}
          <span style={{ color: 'var(--mo-fg-secondary)' }}>{roleLabel}</span>
          {message.harnessKind && (
            <span
              className="rounded px-1.5 py-0.2 font-mono text-[9.5px] font-normal"
              style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-muted)' }}
            >
              {message.harnessKind}
            </span>
          )}
        </span>
        <span className="shrink-0">
          #{message.seq} · {formatRelativeTime(message.createdAt, t, locale)}
        </span>
      </div>

      {isAssistant ? (
        <RichAnswerCard content={raw} />
      ) : parsedUser ? (
        <div className="space-y-2">
          {parsedUser.quoteText && (
            <blockquote
              className="rounded-r-lg border-l-2 px-2.5 py-1.5 text-[11px] whitespace-pre-wrap break-words"
              style={{
                borderColor: 'var(--mo-border-focus)',
                backgroundColor: 'var(--mo-bg-canvas)',
                color: 'var(--mo-fg-secondary)',
              }}
            >
              {parsedUser.quoteText}
            </blockquote>
          )}

          {parsedUser.images.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {parsedUser.images.map((img, i) => (
                <img
                  key={i}
                  src={img.dataUrl}
                  alt={img.name || `image-${i + 1}`}
                  className="max-h-28 max-w-[180px] rounded-lg border object-cover"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                />
              ))}
            </div>
          )}

          {parsedUser.attachments.length > 0 && (
            <div className="space-y-1.5">
              {parsedUser.attachments.map((att, idx) => {
                const Icon =
                  att.kind === 'git-diff'
                    ? GitCompare
                    : att.kind === 'file'
                      ? FileCode2
                      : FileText;
                const badgeText = att.lineCount ? `${att.lineCount} 行` : att.kind;
                if (att.content) {
                  return (
                    <details
                      key={`${att.kind}-${idx}`}
                      className="group overflow-hidden rounded-lg border"
                      style={{
                        borderColor: 'var(--mo-border-default)',
                        backgroundColor: 'var(--mo-bg-canvas)',
                      }}
                    >
                      <summary
                        className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] font-medium select-none hover:bg-[var(--mo-bg-hover)]"
                        style={{ color: 'var(--mo-fg-primary)' }}
                      >
                        <span className="flex min-w-0 items-center gap-1.5 truncate">
                          <Icon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                          <span className="truncate">{att.label}</span>
                        </span>
                        <span
                          className="shrink-0 rounded-full px-1.5 py-0.2 font-mono text-[9.5px]"
                          style={{
                            backgroundColor: 'var(--mo-pill-bg)',
                            color: 'var(--mo-fg-muted)',
                          }}
                        >
                          {badgeText}
                        </span>
                      </summary>
                      <pre
                        className="max-h-60 overflow-auto border-t p-2.5 font-mono text-[10.5px] leading-relaxed whitespace-pre-wrap break-words"
                        style={{
                          borderColor: 'var(--mo-border-default)',
                          color: 'var(--mo-fg-secondary)',
                        }}
                      >
                        {att.content}
                      </pre>
                    </details>
                  );
                }
                return (
                  <span
                    key={`${att.kind}-${idx}`}
                    className="mr-1.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px]"
                    style={{
                      borderColor: 'var(--mo-border-default)',
                      backgroundColor: 'var(--mo-bg-canvas)',
                      color: 'var(--mo-fg-secondary)',
                    }}
                  >
                    <Icon className="h-3 w-3 opacity-75" />
                    <span className="truncate">{att.label}</span>
                  </span>
                );
              })}
            </div>
          )}

          {parsedUser.bodyText && (
            <div
              className="leading-relaxed whitespace-pre-wrap break-words"
              style={{ color: 'var(--mo-fg-primary)' }}
            >
              {parsedUser.bodyText}
            </div>
          )}
        </div>
      ) : (
        <div
          className="leading-relaxed whitespace-pre-wrap break-words"
          style={{ color: 'var(--mo-fg-primary)' }}
        >
          {raw}
        </div>
      )}
    </div>
  );
}
