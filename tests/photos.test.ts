import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { resizeJpeg, photoJpeg } from "@/lib/photos";
import { photoProfile } from "@/config/business";
import type { DriveApi } from "@/lib/drive/client";

const master = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: 150, g: 40, b: 30 } } }).jpeg({ quality: 95 }).toBuffer();

describe("1stDibs photos", () => {
  it("fit inside 2500 × 2500 px, proportions kept, high-quality JPEG in sRGB", async () => {
    const out = await resizeJpeg(await master(6000, 4000), photoProfile("1stdibs"));
    const m = await sharp(out).metadata();
    expect(m.format).toBe("jpeg");
    expect([m.width, m.height]).toEqual([2500, 1667]);
    expect(m.chromaSubsampling).toBe("4:4:4");
    expect(m.space).toBe("srgb");
    const tall = await sharp(await resizeJpeg(await master(3000, 9000), photoProfile("1stdibs"))).metadata();
    expect([tall.width, tall.height]).toEqual([833, 2500]);
  });

  it("small photos are never enlarged", async () => {
    const m = await sharp(await resizeJpeg(await master(1200, 800), photoProfile("1stdibs"))).metadata();
    expect([m.width, m.height]).toEqual([1200, 800]);
  });

  it("1stDibs uses the original master, not Drive's thumbnail; other platforms keep the fast path", async () => {
    const calls: string[] = [];
    const big = await master(5000, 5000);
    const drive = {
      download: async () => { calls.push("download"); return big; },
      image: async () => { calls.push("image"); return { data: await master(3000, 3000), mime: "image/jpeg" }; },
    } as unknown as DriveApi;
    const d = await sharp(await photoJpeg(drive, "f1", photoProfile("1stdibs"))).metadata();
    expect(calls).toEqual(["download"]);
    expect([d.width, d.height]).toEqual([2500, 2500]);
    calls.length = 0;
    await photoJpeg(drive, "f1", photoProfile("chairish"));
    expect(calls).toEqual(["image"]);
  });
});
