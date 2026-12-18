import Foundation

/// Icon name → SF Symbol. Mirrors packages/schema/src/icons.json (`name` → `sfSymbol`);
/// IconsTests asserts parity with that file, so update both together.
public enum IconMap {
    public static let sfSymbols: [String: String] = [
        "calendar": "calendar",
        "clock": "clock",
        "bed": "bed.double",
        "person": "person",
        "people": "person.2",
        "check": "checkmark.circle",
        "alert": "exclamationmark.triangle",
        "bell": "bell",
        "star": "star.fill",
        "heart": "heart.fill",
        "chart": "chart.bar",
        "trend-up": "chart.line.uptrend.xyaxis",
        "trend-down": "chart.line.downtrend.xyaxis",
        "arrow-up": "arrow.up",
        "arrow-down": "arrow.down",
        "dollar": "dollarsign.circle",
        "euro": "eurosign.circle",
        "cart": "cart",
        "box": "shippingbox",
        "truck": "truck.box",
        "house": "house",
        "building": "building.2",
        "key": "key",
        "mail": "envelope",
        "message": "message",
        "phone": "phone",
        "pin": "mappin",
        "sun": "sun.max",
        "moon": "moon",
        "cloud": "cloud",
        "bolt": "bolt.fill",
        "flag": "flag",
        "info": "info.circle",
        "sparkles": "sparkles",
        "newspaper": "newspaper",
        "chevron-right": "chevron.right",
        "checkmark": "checkmark",
        "run": "figure.run",
        "drop": "drop.fill",
        "dumbbell": "dumbbell.fill",
        "book": "book.fill",
        "leaf": "leaf.fill",
        "pencil": "pencil",
        "flame": "flame.fill",
    ]

    public static func sfSymbol(for name: String) -> String? { sfSymbols[name] }
}
