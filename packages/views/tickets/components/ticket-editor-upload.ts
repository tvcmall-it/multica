import type { UploadResult } from "@multica/core/hooks/use-file-upload";

/**
 * Mock upload transport for the ticket editors. ContentEditor owns paste,
 * drop, and upload placeholders; this only turns a File into the UploadResult
 * shape it settles into so pasted images preview locally without a backend.
 */
export async function uploadTicketEditorFile(
  file: File,
  uploadId: string,
): Promise<UploadResult> {
  const url =
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
      ? URL.createObjectURL(file)
      : "";
  const now = new Date().toISOString();
  return {
    id: `att-${uploadId}`,
    workspace_id: "mock",
    issue_id: null,
    comment_id: null,
    chat_session_id: null,
    chat_message_id: null,
    uploader_type: "member",
    uploader_id: "mock-user",
    filename: file.name || "image.png",
    url,
    download_url: url,
    markdown_url: url,
    content_type: file.type || "application/octet-stream",
    size_bytes: file.size,
    created_at: now,
    link: url,
    markdownLink: url,
  };
}
