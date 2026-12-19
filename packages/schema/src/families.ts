import type { Family } from "./types.ts";

export interface Size { width: number; height: number }

/**
 * Widget point sizes per reference device. WidgetKit sizes depend on the screen,
 * so the builder previews against a chosen device. Values from Apple's HIG widget size table.
 */
export interface ReferenceDevice {
  id: string;
  name: string;
  screen: Size;
  families: Record<Family, Size>;
}

export const REFERENCE_DEVICES: ReferenceDevice[] = [
  {
    id: "iphone-6.1",
    name: "iPhone 15 / 16 (6.1\")",
    screen: { width: 393, height: 852 },
    families: {
      systemSmall: { width: 158, height: 158 },
      systemMedium: { width: 338, height: 158 },
      systemLarge: { width: 338, height: 354 },
      accessoryCircular: { width: 72, height: 72 },
      accessoryRectangular: { width: 160, height: 72 },
      accessoryInline: { width: 234, height: 26 },
    },
  },
  {
    id: "iphone-6.7",
    name: "iPhone 15 Plus / Pro Max (6.7\")",
    screen: { width: 430, height: 932 },
    families: {
      systemSmall: { width: 170, height: 170 },
      systemMedium: { width: 364, height: 170 },
      systemLarge: { width: 364, height: 382 },
      accessoryCircular: { width: 76, height: 76 },
      accessoryRectangular: { width: 172, height: 76 },
      accessoryInline: { width: 257, height: 26 },
    },
  },
  {
    id: "iphone-5.4",
    name: "iPhone mini (5.4\")",
    screen: { width: 375, height: 812 },
    families: {
      systemSmall: { width: 155, height: 155 },
      systemMedium: { width: 329, height: 155 },
      systemLarge: { width: 329, height: 345 },
      accessoryCircular: { width: 72, height: 72 },
      accessoryRectangular: { width: 157, height: 72 },
      accessoryInline: { width: 225, height: 26 },
    },
  },
];

export const DEFAULT_DEVICE_ID = "iphone-6.1";

/** Default content margin WidgetKit applies inside the container (when not fullBleed). */
export const WIDGET_CONTENT_MARGIN = 16;
export const WIDGET_CORNER_RADIUS = 22;
/** Corner radius of the Lock Screen rectangle. */
export const ACCESSORY_RECTANGLE_RADIUS = 12;

/** The container a family draws in: its content margin and outline (mirrored in iOS `Layout.swift`). */
export type FamilyFrame =
  | { margin: number; shape: "roundedRectangle"; cornerRadius: number }
  | { margin: number; shape: "circle" | "none" };

export function familyFrame(family: Family): FamilyFrame {
  switch (family) {
    case "accessoryCircular": return { margin: 0, shape: "circle" };
    case "accessoryRectangular": return { margin: 0, shape: "roundedRectangle", cornerRadius: ACCESSORY_RECTANGLE_RADIUS };
    case "accessoryInline": return { margin: 0, shape: "none" };
    default: return { margin: WIDGET_CONTENT_MARGIN, shape: "roundedRectangle", cornerRadius: WIDGET_CORNER_RADIUS };
  }
}

/** Point sizes of the Dynamic Type text styles at the default ("Large") content size. */
export const TEXT_STYLE_SIZES = {
  caption2: 11,
  caption: 12,
  footnote: 13,
  subheadline: 15,
  callout: 16,
  body: 17,
  headline: 17,
  title3: 20,
  title2: 22,
  title: 28,
  largeTitle: 34,
} as const;

export function familySize(family: Family, deviceId = DEFAULT_DEVICE_ID): Size {
  const device = REFERENCE_DEVICES.find((d) => d.id === deviceId) ?? REFERENCE_DEVICES[0]!;
  return device.families[family];
}
