// lib/uploadCancelled.ts
//
// Thrown when the caller cancelled an upload. Told apart from a failure so
// callers can say "you stopped this" instead of "this broke". On its own so
// the pieces that only need to recognize it (the drop zone's retry card)
// don't load the storage code with it.

export class UploadCancelledError extends Error {
  constructor() {
    super("cancelled");
    this.name = "UploadCancelledError";
  }
}
