import { describe, it, expect } from "vitest";
import { folderIdFrom } from "@/components/DocFolderHelp";

describe("folder link → ID", () => {
  it("reads Drive folder links and bare IDs, and rejects doc links", () => {
    expect(folderIdFrom("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr?usp=sharing")).toBe("1AbCdEfGhIjKlMnOpQr");
    expect(folderIdFrom("https://drive.google.com/drive/u/1/folders/0ACF0zAa7M1qaUk9PVA")).toBe("0ACF0zAa7M1qaUk9PVA");
    expect(folderIdFrom("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQr")).toBe("1AbCdEfGhIjKlMnOpQr");
    expect(folderIdFrom("1AbCdEfGhIjKlMnOpQr")).toBe("1AbCdEfGhIjKlMnOpQr");
    expect(folderIdFrom("https://docs.google.com/document/d/1hO1pQCgwOng6ULsef4kNbbuKOV/edit")).toBeNull();
  });
});
