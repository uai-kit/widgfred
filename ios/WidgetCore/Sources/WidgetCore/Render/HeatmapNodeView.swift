import SwiftUI

/// Grid geometry of a Heatmap: column-major, oldest first, the largest square cell that fits both axes.
/// Pure and view-free so it can be unit tested.
struct HeatmapLayout: Equatable {
    let count: Int
    let rows: Int
    let columns: Int
    let spacing: Double
    let cell: Double

    init(count: Int, rows: Int, spacing: Double, width: Double, height: Double) {
        let rows = Swift.max(rows, 1)
        let count = Swift.max(count, 0)
        let columns = (count + rows - 1) / rows
        let gap = Swift.max(spacing, 0)
        self.count = count
        self.rows = rows
        self.columns = columns
        self.spacing = gap
        if count == 0 {
            cell = 0
        } else {
            let byWidth = (width - Double(columns - 1) * gap) / Double(columns)
            let byHeight = (height - Double(rows - 1) * gap) / Double(rows)
            cell = Swift.max(Swift.min(byWidth, byHeight), 0)
        }
    }

    /// Top-left corner of cell `index` (0 = oldest, top of the first column).
    func origin(of index: Int) -> CGPoint {
        CGPoint(
            x: Double(index / rows) * (cell + spacing),
            y: Double(index % rows) * (cell + spacing)
        )
    }
}

struct HeatmapNodeView: View {
    let node: HeatmapNode
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let done = (node.color ?? .literal(.semantic(.accent))).solid(scheme)
        let empty = node.emptyColor?.solid(scheme) ?? done.opacity(0.15)
        let values = node.values
        let rows = node.effectiveRows
        let spacing = node.spacing ?? 2
        let circle = node.effectiveShape == .circle

        GeometryReader { proxy in
            Canvas { context, _ in
                let layout = HeatmapLayout(
                    count: values.count, rows: rows, spacing: spacing,
                    width: proxy.size.width, height: proxy.size.height
                )
                guard layout.cell > 0 else { return }
                let side = CGFloat(layout.cell)
                for index in values.indices {
                    let origin = layout.origin(of: index)
                    let rect = CGRect(x: origin.x, y: origin.y, width: side, height: side)
                    let path = circle
                        ? Path(ellipseIn: rect)
                        : Path(roundedRect: rect, cornerRadius: side * 0.2, style: .continuous)
                    context.fill(path, with: .color(values[index] ? done : empty))
                }
            }
        }
    }
}
