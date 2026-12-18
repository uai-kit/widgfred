import Charts
import SwiftUI

/// Swift Charts mapping: bar/line/area marks, axes hidden unless `showAxis`.
struct ChartNodeView: View {
    let node: ChartNode
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let style = (node.color ?? .literal(.semantic(.accent))).style(scheme)
        let axis: Visibility = node.showAxis == true ? .automatic : .hidden
        Chart(node.data.indices, id: \.self) { i in
            let p = node.data[i]
            switch node.chart {
            case .bar:
                BarMark(x: .value("x", p.x), y: .value("y", p.y)).foregroundStyle(style)
            case .line:
                LineMark(x: .value("x", p.x), y: .value("y", p.y)).foregroundStyle(style)
            case .area:
                AreaMark(x: .value("x", p.x), y: .value("y", p.y)).foregroundStyle(style)
            }
        }
        .chartXAxis(axis)
        .chartYAxis(axis)
        .chartLegend(.hidden)
    }
}
