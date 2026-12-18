import {
  ChartColumn, Circle, Columns3, Gauge, Grid3x3, Layers, Minus, Pill, Rows3, Shapes, SlidersHorizontal, Square, SquareRoundCorner,
  List, StretchHorizontal, StretchVertical, Type, Star, type LucideIcon,
} from "lucide-react";

export const NODE_ICONS: Record<string, LucideIcon> = {
  VStack: Rows3,
  HStack: Columns3,
  ScrollView: StretchVertical,
  ZStack: Layers,
  Spacer: StretchHorizontal,
  Divider: Minus,
  Text: Type,
  Icon: Star,
  Gauge,
  Progress: SlidersHorizontal,
  Chart: ChartColumn,
  Heatmap: Grid3x3,
  Rectangle: Square,
  RoundedRectangle: SquareRoundCorner,
  Circle,
  Capsule: Pill,
  List,
};

export const FALLBACK_NODE_ICON = Shapes;
