// lib/attachmentKinds.ts — what a question can carry, said one way. The
// paperclip, the question box's drop zone and the "settle this" drop zone
// all read this list and this sentence, so they can't drift apart.

/** Word, PowerPoint, Excel and plain-text files: the server reads their
 *  words (lib/officeText), every part of them. Same list as officeKind. */
export const FILE_EXTENSIONS = ["docx", "pptx", "xlsx", "xlsm", "txt", "csv", "tsv", "md", "json", "xml", "log", "yaml", "yml"];

/** What the chat's file pickers offer. */
export const ATTACHMENT_ACCEPT = [
  "image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf",
  ...FILE_EXTENSIONS.map((e) => `.${e}`),
].join(",");

/** The kinds, in words. */
export const ATTACHMENT_KINDS = "PDFs, images, Word, Excel, PowerPoint or text";

/** Where an attached file lives: said the same everywhere. */
export const ATTACHMENT_STAYS = "It stays with this conversation and is not added to the library.";
