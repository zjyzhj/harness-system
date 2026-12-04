import { describe, expect, test } from "bun:test";
import { PlaceStore, shouldShowPlacesBar, validateRemoteUrl, defaultLocalPlace } from "../core/places";

describe("places T", () => {
  test("少于 2 个不显示；远程校验", () => {
    expect(shouldShowPlacesBar([defaultLocalPlace()])).toBe(false);
    expect(validateRemoteUrl("https://office.example:7443").ok).toBe(true);
    expect(validateRemoteUrl("ftp://x").ok).toBe(false);
  });

  test("添加远程地点并切换；UI 视图无 url", () => {
    const store = new PlaceStore();
    store.add({ name: "办公室", kind: "remote", url: "https://office.example:7443", token: "tok" });
    expect(shouldShowPlacesBar(store.list())).toBe(true);
    const views = store.views(() => 3);
    expect(views.length).toBe(2);
    expect((views[1] as any).url).toBeUndefined();
    expect(views[1]!.pending).toBe(3);
    const sw = store.switchTo(views[1]!.id);
    expect(sw.kind).toBe("remote");
    expect(store.active().id).toBe(sw.id);
  });
});
