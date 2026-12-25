"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import { Card } from "@multica/ui/components/ui/card";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@multica/ui/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { FileUploadButton } from "@multica/ui/components/common/file-upload-button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  CheckCircle2,
  ChevronRight,
  Copy,
  CornerUpLeft,
  Link2,
  Loader2,
  MessageSquarePlus,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  SmilePlus,
  Trash2,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ticketPaths as paths } from "../routes";
import { normalizeTicketTime } from "../time";
import {
  ContentEditor,
  ReadonlyContent,
  type ContentEditorRef,
} from "../../editor";
import { useLocale, useT, useTimeAgo } from "../../i18n";
import { InitialAvatar } from "../labels";
import {
  addTicketMessage,
  removeTicketMessage,
  toggleTicketMessageReaction,
  updateTicketMessage,
} from "../mock-data";
import type { TicketMessage } from "../types";
import { uploadTicketEditorFile } from "./ticket-editor-upload";

const REACTION_OPTIONS = [
  { emoji: "👍", key: "thumbs_up" },
  { emoji: "✅", key: "confirmed" },
  { emoji: "🎉", key: "done" },
  { emoji: "❤️", key: "thanks" },
  { emoji: "👀", key: "watching" },
] as const;

function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => false);
  }
  return Promise.resolve(false);
}

function commentExcerpt(markdown: string): string {
  const firstLine = markdown
    .replace(/[#>*_`~-]/g, "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return "";
  return firstLine.length > 50 ? `${firstLine.slice(0, 50)}…` : firstLine;
}

export function TicketCommentCard({
  ticketId,
  message,
  replies = [],
  actorName,
  onChanged,
  onCreateRequirement,
  mentionWorkspaceId,
  threadRootId,
  onReplyRequested,
  isReply = false,
}: {
  ticketId: string;
  message: TicketMessage;
  replies?: TicketMessage[];
  actorName: string;
  onChanged: () => void;
  onCreateRequirement?: (draftTitle: string) => void;
  /** Workspace context for the shared @mention picker. */
  mentionWorkspaceId?: string;
  /** Root comment id used to attach nested replies. */
  threadRootId?: string;
  /** Lets a nested reply focus the root card's reply composer. */
  onReplyRequested?: () => void;
  isReply?: boolean;
}) {
  const { t } = useT("tickets");
  const locale = useLocale();
  const timeAgo = useTimeAgo();
  const [collapsed, setCollapsed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(message.body);
  const [replying, setReplying] = useState(false);
  const [replyValue, setReplyValue] = useState("");
  const editRef = useRef<ContentEditorRef>(null);
  const replyRef = useRef<ContentEditorRef>(null);
  const rootId = threadRootId ?? message.id;
  const isAgent = message.author === "agent";
  const pending = message.status === "pending";
  const failed = message.status === "failed";
  const contentPreview = message.body
    .replace(/[#>*_`~-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);

  useEffect(() => {
    if (editing) editRef.current?.focus();
  }, [editing]);

  useEffect(() => {
    if (replying) replyRef.current?.focus();
  }, [replying]);

  const refresh = () => onChanged();

  const toggleReaction = (emoji: string) => {
    const updated = toggleTicketMessageReaction(ticketId, message.id, emoji);
    if (updated) refresh();
  };

  const startEdit = () => {
    setEditValue(message.body);
    setEditing(true);
  };

  const saveEdit = () => {
    const pending = editRef.current?.flushPendingUpdate?.();
    const nextBody = (
      pending ??
      editRef.current?.getMarkdown() ??
      editValue
    ).trim();
    if (!nextBody) return;
    const updated = updateTicketMessage(ticketId, message.id, {
      body: nextBody,
      editedAt: "刚刚",
    });
    if (!updated) return;
    setEditing(false);
    setEditValue(nextBody);
    refresh();
    toast.success(t(($) => $.detail.comment_updated));
  };

  const startReply = () => {
    if (isReply) {
      onReplyRequested?.();
      return;
    }
    setReplying(true);
  };

  const submitReply = () => {
    const pending = replyRef.current?.flushPendingUpdate?.();
    const body = (
      pending ??
      replyRef.current?.getMarkdown() ??
      replyValue
    ).trim();
    if (!body) return;
    const updated = addTicketMessage(ticketId, {
      parentId: rootId,
      author: "support",
      authorName: actorName,
      body,
      at: "刚刚",
    });
    if (!updated) return;
    replyRef.current?.clearContent();
    setReplyValue("");
    setReplying(false);
    refresh();
    toast.success(t(($) => $.detail.comment_reply_sent));
  };

  const deleteComment = () => {
    const updated = removeTicketMessage(ticketId, message.id);
    if (!updated) return;
    refresh();
    toast.success(t(($) => $.detail.comment_deleted));
  };

  const copyComment = () => {
    void copyText(message.body).then((ok) => {
      if (ok) toast.success(t(($) => $.detail.comment_copied));
    });
  };

  const copyCommentLink = () => {
    const path = paths.ticketDetail(ticketId);
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    void copyText(`${origin}${path}#comment-${message.id}`).then((ok) => {
      if (ok) toast.success(t(($) => $.detail.comment_link_copied));
    });
  };

  const togglePin = () => {
    if (updateTicketMessage(ticketId, message.id, { pinned: !message.pinned })) refresh();
  };

  const toggleResolve = () => {
    if (updateTicketMessage(ticketId, message.id, { resolved: !message.resolved })) {
      refresh();
    }
  };

  const content = (
    <>
      <div className="px-4 py-3 max-md:px-3">
        <div className="flex items-start gap-2.5">
          <InitialAvatar
            name={message.authorName}
            avatarUrl={message.authorAvatarUrl}
            size="md"
            kind={isAgent ? "agent" : "member"}
            className={cn(message.author === "support" && !isAgent && "text-brand")}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="shrink-0 text-body font-medium text-foreground">
                {message.authorName}
              </span>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="shrink-0 cursor-default text-label text-muted-foreground">
                      {timeAgo(normalizeTicketTime(message.at))}
                    </span>
                  }
                />
                <TooltipContent side="top">
                  {new Date(normalizeTicketTime(message.at)).toLocaleString(locale)}
                </TooltipContent>
              </Tooltip>
              {pending && (
                <span className="inline-flex shrink-0 items-center gap-1 text-caption text-muted-foreground">
                  <Loader2
                    className="size-3 animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                  {t(($) => $.discussion.pending)}
                </span>
              )}
              {message.pinned && (
                <span className="inline-flex shrink-0 cursor-default items-center gap-1 text-caption font-medium text-muted-foreground">
                  <Pin className="h-3 w-3" aria-hidden />
                  {t(($) => $.detail.comment_pinned)}
                </span>
              )}
              {message.editedAt && (
                <span className="shrink-0 text-micro text-faint-foreground">
                  {t(($) => $.detail.comment_edited)}
                </span>
              )}
              {message.resolved && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success/10 px-1.5 py-0.5 text-micro text-success">
                  <CheckCircle2 className="size-3" />
                  {t(($) => $.detail.comment_resolved)}
                </span>
              )}
              {collapsed && contentPreview && (
                <span className="min-w-0 flex-1 truncate text-label text-muted-foreground">
                  {contentPreview}
                </span>
              )}
              {collapsed && replies.length > 0 && (
                <span className="shrink-0 text-label text-muted-foreground">
                  {t(($) => $.detail.comment_reply_count, { count: replies.length })}
                </span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {!collapsed && !pending && (
              <>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <IconButton
                      label={t(($) => $.detail.comment_add_reaction)}
                      tooltipSide="bottom"
                      size="icon-xs"
                      className="text-muted-foreground"
                    >
                      <SmilePlus />
                    </IconButton>
                  }
                />
                <DropdownMenuContent align="end" className="flex w-auto gap-0.5 p-1">
                  {REACTION_OPTIONS.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => toggleReaction(option.emoji)}
                      aria-label={t(($) => $.detail.comment_reactions[option.key])}
                      title={t(($) => $.detail.comment_reactions[option.key])}
                      className="inline-flex size-7 items-center justify-center rounded-md text-body transition-colors hover:bg-accent"
                    >
                      {option.emoji}
                    </button>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <IconButton
                      label={t(($) => $.common.more)}
                      tooltipSide="bottom"
                      size="icon-xs"
                      className="text-muted-foreground"
                    >
                      <MoreHorizontal />
                    </IconButton>
                  }
                />
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuGroup>
                    <DropdownMenuItem onClick={startReply}>
                      <CornerUpLeft />
                      {t(($) => $.detail.comment_reply)}
                    </DropdownMenuItem>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <SmilePlus />
                        {t(($) => $.detail.comment_add_reaction)}
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-44">
                        {REACTION_OPTIONS.map((option) => (
                          <DropdownMenuItem
                            key={option.key}
                            onClick={() => toggleReaction(option.emoji)}
                          >
                            <span className="w-4 text-center">{option.emoji}</span>
                            {t(($) => $.detail.comment_reactions[option.key])}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    {!isAgent && (
                      <DropdownMenuItem onClick={startEdit}>
                        <Pencil />
                        {t(($) => $.detail.comment_edit)}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem onClick={toggleResolve}>
                      {message.resolved ? <RotateCcw /> : <CheckCircle2 />}
                      {message.resolved
                        ? t(($) => $.detail.comment_unresolve)
                        : t(($) => $.detail.comment_resolve)}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={togglePin}>
                      {message.pinned ? <PinOff /> : <Pin />}
                      {message.pinned
                        ? t(($) => $.detail.comment_unpin)
                        : t(($) => $.detail.comment_pin)}
                    </DropdownMenuItem>
                    {onCreateRequirement && (
                      <DropdownMenuItem
                        onClick={() =>
                          onCreateRequirement(commentExcerpt(message.body))
                        }
                      >
                        <MessageSquarePlus />
                        {t(($) => $.detail.comment_create_requirement)}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem onClick={copyComment}>
                      <Copy />
                      {t(($) => $.detail.comment_copy)}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={copyCommentLink}>
                      <Link2 />
                      {t(($) => $.detail.comment_copy_link)}
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem variant="destructive" onClick={deleteComment}>
                      <Trash2 />
                      {t(($) => $.detail.comment_delete)}
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>

              </>
            )}
            {!isReply && (
              <IconButton
                label={
                  collapsed
                    ? t(($) => $.detail.comment_expand)
                    : t(($) => $.detail.comment_collapse)
                }
                tooltipSide="bottom"
                size="icon-xs"
                className="text-muted-foreground"
                aria-expanded={!collapsed}
                onClick={() => setCollapsed((value) => !value)}
              >
                <ChevronRight
                  aria-hidden="true"
                  className={cn(
                    "size-3.5 transition-transform motion-reduce:transition-none",
                    !collapsed && "rotate-90",
                  )}
                />
              </IconButton>
            )}
          </div>
        </div>

        {!collapsed && (
          <>
            {editing ? (
              <div className="mt-2">
                <div className="flex min-h-20 flex-col rounded-md border border-border bg-background px-3 py-2">
                  <ContentEditor
                    key={`edit-${message.id}`}
                    ref={editRef}
                    defaultValue={editValue}
                    placeholder={t(($) => $.detail.comment_placeholder)}
                    ariaLabel={t(($) => $.detail.comment_edit)}
                    onUpdate={setEditValue}
                    onUploadFile={uploadTicketEditorFile}
                    mentionWorkspaceId={mentionWorkspaceId}
                    debounceMs={100}
                    className="min-h-20"
                  />
                </div>
                <div className="mt-2 flex justify-end gap-1.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setEditing(false);
                      setEditValue(message.body);
                    }}
                  >
                    {t(($) => $.detail.comment_cancel)}
                  </Button>
                  <Button size="xs" onClick={saveEdit}>
                    {t(($) => $.detail.comment_save)}
                  </Button>
                </div>
              </div>
            ) : pending ? (
              message.body.trim() ? (
                <ReadonlyContent
                  content={message.body}
                  className="mt-2 text-body leading-relaxed text-foreground"
                />
              ) : null
            ) : failed ? (
              <p className="mt-2 whitespace-pre-wrap break-words text-body text-destructive">
                {t(($) => $.discussion.failed)}
                {message.error ? `：${message.error}` : ""}
              </p>
            ) : (
              <ReadonlyContent
                content={message.body}
                className="mt-2 text-body leading-relaxed text-foreground"
              />
            )}

            {message.reactions && message.reactions.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {message.reactions.map((reaction) => (
                  <button
                    key={reaction.emoji}
                    type="button"
                    onClick={() => toggleReaction(reaction.emoji)}
                    aria-pressed={reaction.reacted}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md border px-2 text-caption transition-colors",
                      reaction.reacted
                        ? "border-brand/30 bg-brand/10 text-brand"
                        : "border-border bg-muted/40 text-muted-foreground hover:bg-muted",
                    )}
                  >
                    <span>{reaction.emoji}</span>
                    <span className="tabular-nums">{reaction.count}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {!collapsed && replies.length > 0 && (
        <div className="border-t border-border/60">
          {replies.map((reply) => (
            <TicketCommentCard
              key={reply.id}
              ticketId={ticketId}
              message={reply}
              actorName={actorName}
              onChanged={onChanged}
              onCreateRequirement={onCreateRequirement}
              mentionWorkspaceId={mentionWorkspaceId}
              threadRootId={rootId}
              onReplyRequested={() => setReplying(true)}
              isReply
            />
          ))}
        </div>
      )}

      {!collapsed && !isReply && (
        <div className="border-t border-border/60 px-4 py-2.5 max-md:px-3">
          {replying ? (
            <div className="flex items-start gap-2">
              <InitialAvatar name={actorName} size="sm" className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex min-h-16 flex-col rounded-md border border-border bg-background px-3 py-2">
                  <ContentEditor
                    ref={replyRef}
                    defaultValue=""
                    placeholder={t(($) => $.detail.comment_reply_placeholder)}
                    ariaLabel={t(($) => $.detail.comment_reply_placeholder)}
                    onUpdate={setReplyValue}
                    onSubmit={submitReply}
                    onUploadFile={uploadTicketEditorFile}
                    mentionWorkspaceId={mentionWorkspaceId}
                    debounceMs={100}
                    className="min-h-16"
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between">
                  <FileUploadButton
                    multiple
                    onSelect={(file) => replyRef.current?.uploadFile(file)}
                  />
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setReplying(false);
                        setReplyValue("");
                        replyRef.current?.clearContent();
                      }}
                    >
                      {t(($) => $.detail.comment_cancel)}
                    </Button>
                    <Button size="xs" disabled={!replyValue.trim()} onClick={submitReply}>
                      {t(($) => $.detail.comment_reply)}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={startReply}
              className="flex w-full items-center gap-2 rounded-md py-1 text-left text-caption text-muted-foreground transition-colors hover:text-foreground"
            >
              <InitialAvatar name={actorName} size="sm" className="shrink-0" />
              <span className="flex-1">{t(($) => $.detail.comment_reply_placeholder)}</span>
              <Paperclip className="size-3.5" />
            </button>
          )}
        </div>
      )}
    </>
  );

  if (isReply) {
    return (
      <div
        id={`comment-${message.id}`}
        className="border-t border-border/60 first:border-t-0"
      >
        {content}
      </div>
    );
  }

  return (
    <div id={`comment-${message.id}`}>
      <Card data-mc="comment" size="sm" className="gap-0 overflow-clip !py-0">
        {content}
      </Card>
    </div>
  );
}
