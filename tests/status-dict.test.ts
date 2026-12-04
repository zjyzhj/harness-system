import { describe, expect, test } from "bun:test";
import {
  STATUS_LABELS,
  STATUS_MERGE_ORDER,
  statusLabelOf,
  mergeDisplayStates,
  busyLabelOf,
  isDisplayState,
} from "../core/status-dict";

describe("G14 Wave0 status-dict", () => {
  test("G13 §5.3 中文表齐全", () => {
    expect(STATUS_LABELS.waiting).toBe("等你");
    expect(STATUS_LABELS.running).toBe("工作中");
    expect(STATUS_LABELS.error).toBe("失败");
    expect(STATUS_LABELS.stopped).toBe("已停止");
    expect(STATUS_LABELS.held).toBe("搁置");
    expect(STATUS_LABELS.voice).toBe("通话中");
    expect(STATUS_LABELS.exclusive).toBe("接管中");
    expect(STATUS_LABELS.idle).toBe("空闲");
    expect(STATUS_MERGE_ORDER[0]).toBe("waiting");
  });

  test("statusLabelOf 接受字符串与对象", () => {
    expect(statusLabelOf("waiting")).toBe("等你");
    expect(statusLabelOf({ state: "running" })).toBe("工作中");
    expect(statusLabelOf(null)).toBe("");
    expect(statusLabelOf({ state: "RUNNING" as any })).toBe("");
    expect(isDisplayState("idle")).toBe(true);
    expect(isDisplayState("nope")).toBe(false);
  });

  test("mergeDisplayStates 优先级 waiting > error > running > idle", () => {
    expect(mergeDisplayStates(["running", "waiting"])).toBe("waiting");
    expect(mergeDisplayStates(["idle", "error", "running"])).toBe("error");
    expect(mergeDisplayStates([])).toBe("idle");
    expect(mergeDisplayStates([null, undefined])).toBe("idle");
  });

  test("busyLabelOf", () => {
    expect(busyLabelOf("exclusive")).toEqual({ state: "exclusive", label: "接管中" });
    expect(busyLabelOf({})).toEqual({ state: "", label: "" });
  });
});
