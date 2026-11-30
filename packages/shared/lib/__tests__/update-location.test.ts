import { describe, expect, it } from "vitest";
import { isReadOnlyInstallError, updateLocationProblem } from "../update-location";

describe("updateLocationProblem", () => {
  it("knows an app opened from Downloads, which macOS runs from a read-only copy", () => {
    expect(
      updateLocationProblem("/private/var/folders/x1/abc/T/AppTranslocation/1F2E3D4C/d/Scoutable.app/Contents/Resources"),
    ).toBe("translocated");
  });

  it("knows an app opened from its disk image", () => {
    expect(updateLocationProblem("/Volumes/Scoutable/Scoutable.app/Contents/Resources")).toBe("disk-image");
  });

  it("leaves an app in Applications alone, on the main drive or another one", () => {
    expect(updateLocationProblem("/Applications/Scoutable.app/Contents/Resources")).toBeNull();
    expect(updateLocationProblem("/Users/coach/Applications/Scoutable.app/Contents/Resources")).toBeNull();
    expect(updateLocationProblem("/Volumes/Work/Applications/Scoutable.app/Contents/Resources")).toBeNull();
  });

  it("says nothing when it can't tell, as on Windows or without a path", () => {
    expect(updateLocationProblem("C:\\Program Files\\Scoutable")).toBeNull();
    expect(updateLocationProblem(null)).toBeNull();
    expect(updateLocationProblem("")).toBeNull();
  });
});

describe("isReadOnlyInstallError", () => {
  it("knows the updater's read-only failure, however it is worded", () => {
    expect(isReadOnlyInstallError("Read-only file system (os error 30)")).toBe(true);
    expect(isReadOnlyInstallError("failed to move: read-only file system")).toBe(true);
  });

  it("leaves other failures alone", () => {
    expect(isReadOnlyInstallError("error sending request for url")).toBe(false);
    expect(isReadOnlyInstallError("Permission denied (os error 13)")).toBe(false);
    expect(isReadOnlyInstallError(null)).toBe(false);
  });
});
