"use client";

import { memo } from "react";
import { TitleEditor } from "../../editor";

/**
 * TitleEditor's Tiptap useEditor compares its options on every render; inside
 * dialogs that re-render while typing (validation state, previews, debounced
 * editor updates) the fresh extensions/editorProps make it reconfigure the
 * editor on each parent render. Memoizing the wrapper keeps the editor's
 * options stable unless its own props actually change.
 */
export const MemoTitleEditor = memo(TitleEditor);
MemoTitleEditor.displayName = "MemoTitleEditor";
