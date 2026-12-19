import Foundation

/// The kind of a stored value (`StoreItem.kind`).
public enum ChangeKind: String, Equatable, Hashable, Sendable, Codable {
    case count, choice, date
}

/// A stored value as the server reports it: a number (count), an option id or a `YYYY-MM-DD` day (as a string).
/// "No value" is a Swift `nil` around this type.
public enum ChangeValue: Equatable, Hashable, Sendable, Codable {
    case number(Double)
    case string(String)

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let n = try? c.decode(Double.self) {
            self = .number(n)
        } else {
            self = .string(try c.decode(String.self))
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .number(let n): try c.encode(n)
        case .string(let s): try c.encode(s)
        }
    }

    /// A whole number prints without a decimal point ("3").
    public var text: String {
        switch self {
        case .number(let n): n == n.rounded() && abs(n) < 1e15 ? String(Int(n)) : String(n)
        case .string(let s): s
        }
    }
}

/// What one tap sends, built from the resolved `change.op` (never from a nullable field, so a clear is explicit).
public enum ChangeOperation: Equatable, Hashable, Sendable {
    case add(Int)
    case set(String)
    case clear
    case today

    /// From the widget intent's parameters (`op` as a string; `add`/`set` only matter for their op). Nil when the
    /// parameters don't describe a valid operation (unknown op, `add` of 0, `set` with no option).
    public init?(op: String, add: Int, set: String) {
        switch op {
        case "add" where add != 0: self = .add(add)
        case "set" where !set.isEmpty: self = .set(set)
        case "clear": self = .clear
        case "today": self = .today
        default: return nil
        }
    }

    /// The intent's string form of the operation.
    public var name: String {
        switch self {
        case .add: "add"
        case .set: "set"
        case .clear: "clear"
        case .today: "today"
        }
    }

    public var addAmount: Int { if case .add(let n) = self { n } else { 0 } }
    public var setOption: String { if case .set(let s) = self { s } else { "" } }
}

/// `change: { store, item, op, ... }` on any node (ChangeAction in node.ts): "change a value" for one item of a built-in
/// store. The server fills everything but `store`/`item` when it resolves the layout; the device reads the operation only
/// from `op` (plus `add` or `set`). Fields this build doesn't understand are ignored, never fatal.
public struct ChangeAction: Equatable, Hashable, Sendable, Codable {
    public enum Op: String, Equatable, Hashable, Sendable, Codable {
        case add, set, clear, today
    }

    public var store: String
    public var item: String
    public var op: Op
    /// The value as the widget was resolved (number, option id, day), nil when none.
    public var value: ChangeValue?
    public var kind: ChangeKind?
    public var itemName: String?
    /// Ready-made accessibility label ("Add 1 to Glasses, 3 of 8").
    public var label: String?
    public var goal: Int?
    public var optionLabel: String?
    public var add: Int?
    public var set: String?
    /// Key into the snapshot's `variants` (what the widget looks like after this tap); nil when the tap changes nothing.
    public var variant: String?

    public init(
        store: String, item: String, op: Op, value: ChangeValue? = nil, kind: ChangeKind? = nil,
        itemName: String? = nil, label: String? = nil, goal: Int? = nil, optionLabel: String? = nil,
        add: Int? = nil, set: String? = nil, variant: String? = nil
    ) {
        self.store = store; self.item = item; self.op = op; self.value = value; self.kind = kind
        self.itemName = itemName; self.label = label; self.goal = goal; self.optionLabel = optionLabel
        self.add = add; self.set = set; self.variant = variant
    }

    private enum Keys: String, CodingKey {
        case store, item, op, value, kind, itemName, label, goal, optionLabel, add, set, today, variant
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        store = try c.decode(String.self, forKey: .store)
        item = try c.decode(String.self, forKey: .item)
        op = try c.decode(Op.self, forKey: .op)
        value = (try? c.decodeIfPresent(ChangeValue.self, forKey: .value)) ?? nil
        kind = (try? c.decodeIfPresent(ChangeKind.self, forKey: .kind)) ?? nil
        itemName = (try? c.decodeIfPresent(String.self, forKey: .itemName)) ?? nil
        label = (try? c.decodeIfPresent(String.self, forKey: .label)) ?? nil
        goal = (try? c.decodeFlexibleInt(forKey: .goal)) ?? nil
        optionLabel = (try? c.decodeIfPresent(String.self, forKey: .optionLabel)) ?? nil
        add = (try? c.decodeFlexibleInt(forKey: .add)) ?? nil
        set = (try? c.decodeIfPresent(String.self, forKey: .set)) ?? nil
        variant = (try? c.decodeIfPresent(String.self, forKey: .variant)) ?? nil
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(store, forKey: .store)
        try c.encode(item, forKey: .item)
        try c.encode(op, forKey: .op)
        try c.encodeIfPresent(value, forKey: .value)
        try c.encodeIfPresent(kind, forKey: .kind)
        try c.encodeIfPresent(itemName, forKey: .itemName)
        try c.encodeIfPresent(label, forKey: .label)
        try c.encodeIfPresent(goal, forKey: .goal)
        try c.encodeIfPresent(optionLabel, forKey: .optionLabel)
        try c.encodeIfPresent(add, forKey: .add)
        try c.encodeIfPresent(set, forKey: .set)
        try c.encodeIfPresent(variant, forKey: .variant)
    }

    /// What a tap sends; nil when the action lacks what its op needs (a zero or missing `add`, a `set` without option).
    public var operation: ChangeOperation? {
        switch op {
        case .add: if let add, add != 0 { .add(add) } else { nil }
        case .set: if let set, !set.isEmpty { .set(set) } else { nil }
        case .clear: .clear
        case .today: .today
        }
    }

    /// VoiceOver label, nil when the server sent none.
    public var accessibilityLabel: String? {
        guard let label, !label.isEmpty else { return nil }
        return label
    }
}

/// Response of `POST /v1/device/values`: the stored value (nil when cleared) and the changed day (`""` for date items).
public struct ChangeResult: Equatable, Sendable, Decodable {
    public var value: ChangeValue?
    public var day: String

    public init(value: ChangeValue?, day: String) { self.value = value; self.day = day }

    private enum Keys: String, CodingKey { case value, day }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        value = (try? c.decodeIfPresent(ChangeValue.self, forKey: .value)) ?? nil
        day = (try? c.decodeIfPresent(String.self, forKey: .day)) ?? ""
    }
}

/// The body of `POST /v1/device/values`: exactly one of `add`, `set` (a string, or an explicit `null` to clear) or
/// `today`. Swift's synthesized Codable would drop a nil `set`, so the clear is encoded by hand.
public struct ChangeRequestBody: Equatable, Sendable, Encodable {
    public var definitionId: String
    public var store: String
    public var item: String
    public var requestId: String
    public var operation: ChangeOperation
    /// The tap's day (`YYYY-MM-DD`) in the snapshot's time zone; nil sends none.
    public var day: String?

    public init(
        definitionId: String, store: String, item: String, requestId: String, operation: ChangeOperation, day: String? = nil
    ) {
        self.definitionId = definitionId; self.store = store; self.item = item
        self.requestId = requestId; self.operation = operation; self.day = day
    }

    private enum Keys: String, CodingKey { case definitionId, store, item, requestId, add, set, today, day }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(definitionId, forKey: .definitionId)
        try c.encode(store, forKey: .store)
        try c.encode(item, forKey: .item)
        try c.encode(requestId, forKey: .requestId)
        try c.encodeIfPresent(day, forKey: .day)
        switch operation {
        case .add(let n): try c.encode(n, forKey: .add)
        case .set(let option): try c.encode(option, forKey: .set)
        case .clear: try c.encodeNil(forKey: .set)
        case .today: try c.encode(true, forKey: .today)
        }
    }
}

/// A fresh `requestId` per tap (1–64 chars of `[A-Za-z0-9_-]`); the same id is reused if the tap is retried.
public enum ChangeRequestID {
    public static func make() -> String { UUID().uuidString }
}
