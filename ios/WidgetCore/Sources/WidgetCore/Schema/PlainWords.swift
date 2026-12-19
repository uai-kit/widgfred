import Foundation

// The app page's plain-words strings (S4, S6, S7), kept here so they are unit-tested.

extension String {
    /// An id in words for people: splits on `-`, `_` and camelCase, first letter uppercase, the rest lowercase
    /// ("habits" → "Habits", "morning_run" → "Morning run", "storyDetail" → "Story detail").
    public var humanized: String {
        var words: [String] = []
        var word = ""
        let chars = Array(self)
        for (i, ch) in chars.enumerated() {
            if ch == "-" || ch == "_" || ch.isWhitespace {
                if !word.isEmpty { words.append(word); word = "" }
                continue
            }
            if ch.isUppercase, !word.isEmpty {
                let prevLower = chars[i - 1].isLowercase || chars[i - 1].isNumber
                let acronymEnd = chars[i - 1].isUppercase && i + 1 < chars.count && chars[i + 1].isLowercase
                if prevLower || acronymEnd { words.append(word); word = "" }
            }
            word.append(ch)
        }
        if !word.isEmpty { words.append(word) }
        let text = words.map { $0.lowercased() }.joined(separator: " ")
        return text.prefix(1).uppercased() + text.dropFirst()
    }
}

extension Family {
    /// "small" / "medium" / "large", or the Lock Screen wording.
    public var sizeName: String {
        switch self {
        case .systemSmall: "small"
        case .systemMedium: "medium"
        case .systemLarge: "large"
        case .accessoryCircular: "Lock Screen: round"
        case .accessoryRectangular: "Lock Screen: rectangle"
        case .accessoryInline: "Lock Screen: one line"
        }
    }
}

extension ActivityEvent {
    public var text: String { text(now: Date(), calendar: .current) }

    /// `now` and `calendar` decide whether a count's day reads "today" or "on Dec 18".
    public func text(now: Date, calendar: Calendar) -> String {
        let base = baseText(now: now, calendar: calendar)
        guard undone else { return base }
        switch kind {
        case .checkSet, .valueSet: return "\(base) (undone)"
        default: return base
        }
    }

    private func baseText(now: Date, calendar: Calendar) -> String {
        let size = family.map { " (\($0.sizeName))" } ?? ""
        switch kind {
        case .definitionPublished(let version):
            return version.map { "Updated to version \($0)" } ?? "Updated"
        case .snapshotResolved:
            return "Widget updated\(size)"
        case .snapshotFetched:
            return "Widget refreshed\(size)"
        case .screenOpened(let screen):
            return "Opened \(screen.humanized)"
        case .checkSet(_, let item, let itemName, let done, _):
            return "\(done ? "Checked off" : "Unchecked") \(itemName ?? item)"
        case .valueSet(_, let item, let itemName, let kind, let value, let optionLabel, let day, let serverToday):
            let name = itemName ?? item
            guard let value else { return "\(name): cleared" }
            switch kind {
            case .date:
                return "\(name): reset to \(ShortDate.text(day: value.text, now: now, calendar: calendar))"
            case .choice:
                return "\(name): \(optionLabel ?? value.text)"
            case .count, nil:
                guard let day, !day.isEmpty else { return "\(name): \(value.text)" }
                // The server knows the user's day; the device calendar is only the fallback for older servers.
                let isToday = serverToday ?? (day == ShortDate.dayString(now, calendar: calendar))
                return "\(name): \(value.text) \(isToday ? "today" : "on \(ShortDate.text(day: day, now: now, calendar: calendar))")"
            }
        }
    }
}

/// A displayed activity line: consecutive "Widget refreshed" events of one family become one line with a count (F13),
/// because every widget fetch is an event and would drown the rest.
public struct ActivityLine: Equatable, Sendable, Identifiable {
    /// Index of the line's newest event in the source list (unique and stable for one list).
    public var id: Int
    public var text: String
    /// The newest event's time (ISO 8601).
    public var at: String
    public var count: Int
    /// Every event of the line came from this device.
    public var thisDevice: Bool

    public var date: Date? { ISODate.parse(at) }

    /// `events` newest first, as the API returns them.
    public static func lines(from events: [ActivityEvent]) -> [ActivityLine] {
        var lines: [ActivityLine] = []
        var runStart: (index: Int, event: ActivityEvent)?
        var run = 0
        var runThisDevice = true

        func flush() {
            guard let (index, event) = runStart else { return }
            let text = run > 1 ? "\(event.text) · \(run) times" : event.text
            lines.append(ActivityLine(id: index, text: text, at: event.at, count: run, thisDevice: runThisDevice))
            runStart = nil
            run = 0
        }

        for (index, event) in events.enumerated() {
            if event.kind == .snapshotFetched {
                if let start = runStart, start.event.kind == .snapshotFetched, start.event.family == event.family {
                    run += 1
                    runThisDevice = runThisDevice && event.thisDevice
                    continue
                }
            }
            flush()
            runStart = (index, event)
            run = 1
            runThisDevice = event.thisDevice
            if event.kind != .snapshotFetched {
                flush()
            }
        }
        flush()
        return lines
    }
}

extension AppPermission {
    public var text: String {
        switch self {
        case .network(let host): host == "*" ? "Connects to sites chosen by its data" : "Connects to \(host)"
        case .service(let name): "Gets data from \(name)"
        case .secret(let name): "Uses your saved key \(name)"
        case .checkins: "Saves your check-ins"
        case .values: "Saves what you log"
        case .push: "Gets updates in the background"
        }
    }
}

extension AppDataList {
    /// "habits: 6 items, 143 check-ins since Mar 2".
    public func text(now: Date = Date(), calendar: Calendar = .current) -> String {
        var s = "\(id.humanized): \(items) \(items == 1 ? "item" : "items"), \(checkins) \(checkins == 1 ? "check-in" : "check-ins")"
        if let since, let day = ShortDate.parse(day: since) {
            let year = calendar.component(.year, from: now)
            s += " since \(ShortDate.text(month: day.month, day: day.day, year: day.year == year ? nil : day.year))"
        }
        return s
    }
}

extension AppDataStore {
    /// "Water: 1 item, 42 entries since Nov 2".
    public func text(now: Date = Date(), calendar: Calendar = .current) -> String {
        var s = "\(id.humanized): \(items) \(items == 1 ? "item" : "items"), \(entries) \(entries == 1 ? "entry" : "entries")"
        if let since, let day = ShortDate.parse(day: since) {
            let year = calendar.component(.year, from: now)
            s += " since \(ShortDate.text(month: day.month, day: day.day, year: day.year == year ? nil : day.year))"
        }
        return s
    }
}

enum ShortDate {
    /// A `YYYY-MM-DD` day as "Dec 19" ("Dec 19, 2025" in another year); anything else is shown as written.
    static func text(day s: String, now: Date, calendar: Calendar) -> String {
        guard let d = parse(day: s) else { return s }
        return text(month: d.month, day: d.day, year: d.year == calendar.component(.year, from: now) ? nil : d.year)
    }

    /// `now` as `YYYY-MM-DD` in `calendar`.
    static func dayString(_ now: Date, calendar: Calendar) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 1, c.day ?? 1)
    }

    static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    /// "Mar 2" or "Mar 2, 2025".
    static func text(month: Int, day: Int, year: Int?) -> String {
        let base = "\(months[max(1, min(12, month)) - 1]) \(day)"
        return year.map { "\(base), \($0)" } ?? base
    }

    /// `YYYY-MM-DD` (no time zone: the day is shown as written).
    static func parse(day s: String) -> (year: Int, month: Int, day: Int)? {
        let parts = s.split(separator: "-")
        guard parts.count == 3, let y = Int(parts[0]), let m = Int(parts[1]), let d = Int(parts[2]),
              (1...12).contains(m), (1...31).contains(d) else { return nil }
        return (y, m, d)
    }

    static func text(date: Date, now: Date, calendar: Calendar, alwaysYear: Bool) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        let sameYear = c.year == calendar.component(.year, from: now)
        return text(month: c.month ?? 1, day: c.day ?? 1, year: alwaysYear || !sameYear ? c.year : nil)
    }
}

public enum RelativeTime {
    /// "just now", "5 minutes ago", "yesterday", "4 days ago", else the date ("Mar 2", "Mar 2, 2025").
    public static func ago(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        let seconds = now.timeIntervalSince(date)
        switch seconds {
        case ..<60: return "just now"
        case ..<3600: return plural(Int(seconds / 60), "minute") + " ago"
        case ..<86_400: return plural(Int(seconds / 3600), "hour") + " ago"
        case ..<(7 * 86_400):
            let days = Int(seconds / 86_400)
            return days == 1 ? "yesterday" : plural(days, "day") + " ago"
        default: return ShortDate.text(date: date, now: now, calendar: calendar, alwaysYear: false)
        }
    }

    /// "Updated 2 hours ago"; nil without a (valid) publish time.
    public static func updated(_ iso: String?, now: Date = Date(), calendar: Calendar = .current) -> String? {
        guard let iso, let date = ISODate.parse(iso) else { return nil }
        let when = ago(date, now: now, calendar: calendar)
        return "Updated \(when)"
    }

    /// "Updated Mar 2, 2026" (the About section).
    public static func updatedOn(_ iso: String?, now: Date = Date(), calendar: Calendar = .current) -> String? {
        guard let iso, let date = ISODate.parse(iso) else { return nil }
        return "Updated " + ShortDate.text(date: date, now: now, calendar: calendar, alwaysYear: true)
    }

    private static func plural(_ n: Int, _ unit: String) -> String {
        "\(n) \(unit)\(n == 1 ? "" : "s")"
    }
}
