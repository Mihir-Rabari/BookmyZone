import { describe, expect, it } from "vitest";
import { iconRegistry, stationTypeIcon } from "./index";

describe("stationTypeIcon", () => {
  it.each([
    ["Gaming PC", "stationPc"],
    ["PS5 Couch", "stationConsole"],
    ["Xbox", "stationConsole"],
    ["VR Bay", "stationVr"],
    ["Racing Rig", "stationWheel"],
    ["Something else", "stationOther"],
    [undefined, "stationOther"],
  ])("%s -> %s", (name, icon) => {
    expect(stationTypeIcon(name)).toBe(icon);
    expect(iconRegistry[icon as keyof typeof iconRegistry]).toBeDefined();
  });
});
