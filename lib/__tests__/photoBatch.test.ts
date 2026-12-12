// Photos of one "Add a new document", joined into one PDF (lib/photoBatch):
// which go together, and each one's size read from its own header.
import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import { JOIN_MAX_BYTES, JOIN_MAX_PAGES, jpegSize, photoGroups } from "@/lib/photoBatch";
import { pagesToPdf } from "@/lib/scan/toPdf";

// The smallest JPEG header the PDF writer reads (as in the scanner's tests).
const jpegHeader = (w: number, h: number) =>
  new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03,
    0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);

describe("photos of one Add, joined", () => {
  it("small photos go together; a group ends before it passes the size", () => {
    const mb = 1024 * 1024;
    expect(photoGroups([1000, 2000, 3000])).toEqual([[0, 1, 2]]);
    expect(photoGroups([1.5 * mb, 1.5 * mb, 1.5 * mb])).toEqual([[0, 1], [2]]);
    expect(photoGroups([])).toEqual([]);
  });

  it("a photo too big to share a send goes alone, and a group holds at most 60", () => {
    expect(photoGroups([JOIN_MAX_BYTES + 1, 1000])).toEqual([[0], [1]]);
    expect(photoGroups(Array.from({ length: 65 }, () => 1)).map((g) => g.length)).toEqual([JOIN_MAX_PAGES, 5]);
  });

  it("reads a JPEG's size from its header, and says no to what isn't one", () => {
    expect(jpegSize(jpegHeader(1700, 2200))).toEqual({ w: 1700, h: 2200 });
    // With a block before the size, as a camera writes its own notes first.
    const withNotes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x00, 0x00, ...jpegHeader(640, 480).subarray(2)]);
    expect(jpegSize(withNotes)).toEqual({ w: 640, h: 480 });
    expect(jpegSize(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBeNull();
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
  });

  it("the joined file is one PDF, a page a photo", async () => {
    const photos = [jpegHeader(1700, 2200), jpegHeader(2200, 1700), jpegHeader(800, 600)];
    const pages = photos.map((jpeg) => {
      const size = jpegSize(jpeg);
      if (!size) throw new Error("not a photo");
      return { jpeg, w: size.w, h: size.h };
    });
    const pdf = await pagesToPdf(pages);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(3);
  });
});
