import type { UploadResult } from "@multica/core/hooks/use-file-upload";
import { ticketApi } from "../api";

/**
 * Uploads a ticket editor file to the ticket backend and returns a durable
 * URL that survives reloads. ContentEditor owns paste, drop, and upload
 * placeholders; this settles them into the persisted attachment record.
 */
export async function uploadTicketEditorFile(
  file: File,
  _uploadId: string,
): Promise<UploadResult> {
  const uploaded = await ticketApi.uploadAttachment(file);
  const url = uploaded.url;
  const downloadUrl = uploaded.download_url || url;
  const markdownUrl = uploaded.markdown_url || url;
  return {
    id: uploaded.id,
    workspace_id: "",
    issue_id: null,
    comment_id: null,
    chat_session_id: null,
    chat_message_id: null,
    uploader_type: "member",
    uploader_id: "",
    filename: uploaded.filename,
    url,
    download_url: downloadUrl,
    markdown_url: markdownUrl,
    content_type: uploaded.content_type,
    size_bytes: uploaded.size_bytes,
    created_at: uploaded.created_at || new Date().toISOString(),
    link: url,
    markdownLink: markdownUrl,
  };
}
