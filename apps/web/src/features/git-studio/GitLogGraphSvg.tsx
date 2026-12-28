import type { CommitGraphItem } from './gitStudioApi';

export const GRAPH_LANE_COLORS = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#f59e0b', // amber
  '#a855f7', // purple
  '#ef4444', // red
  '#06b6d4', // cyan
  '#ec4899', // pink
  '#84cc16', // lime
] as const;

export const GRAPH_ROW_HEIGHT = 36;
export const GRAPH_LANE_WIDTH = 14;
export const GRAPH_PAD_LEFT = 10;

export function graphColor(colorIdx: number): string {
  return GRAPH_LANE_COLORS[Math.abs(colorIdx) % GRAPH_LANE_COLORS.length];
}

export function laneX(lane: number): number {
  return GRAPH_PAD_LEFT + lane * GRAPH_LANE_WIDTH;
}

export function computeGraphSvgWidth(maxLanes: number): number {
  const clamped = Math.max(1, Math.min(maxLanes, 28));
  return GRAPH_PAD_LEFT * 2 + (clamped - 1) * GRAPH_LANE_WIDTH + 6;
}

export interface GitLogGraphRowProps {
  commit: CommitGraphItem;
  maxLanes: number;
  selected?: boolean;
}

/**
 * Renders the colored SVG commit graph cell for a single commit row (IDEA Git Log style).
 * Draws vertical pass-through lines, smooth cubic Bezier branch/merge curves, and node dot.
 */
export function GitLogGraphRow({ commit, maxLanes, selected = false }: GitLogGraphRowProps) {
  const width = computeGraphSvgWidth(maxLanes);
  const height = GRAPH_ROW_HEIGHT;
  const cy = height / 2;
  const nodeX = laneX(commit.lane);
  const nodeColor = graphColor(commit.colorIdx);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="block shrink-0"
      aria-hidden="true"
    >
      {commit.edges.map((edge, idx) => {
        const stroke = graphColor(edge.colorIdx);
        const x1 = laneX(edge.fromLane);
        const x2 = laneX(edge.toLane);

        if (edge.kind === 'pass') {
          return (
            <line
              key={idx}
              x1={x1}
              y1={0}
              x2={x2}
              y2={height}
              stroke={stroke}
              strokeWidth={1.8}
              strokeLinecap="round"
            />
          );
        }

        if (edge.kind === 'top') {
          if (x1 === x2) {
            return (
              <line
                key={idx}
                x1={x1}
                y1={0}
                x2={x2}
                y2={cy}
                stroke={stroke}
                strokeWidth={1.8}
              />
            );
          }
          const d = `M ${x1} 0 C ${x1} ${cy * 0.65}, ${x2} ${cy * 0.35}, ${x2} ${cy}`;
          return (
            <path
              key={idx}
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={1.8}
            />
          );
        }

        // "bottom"
        if (x1 === x2) {
          return (
            <line
              key={idx}
              x1={x1}
              y1={cy}
              x2={x2}
              y2={height}
              stroke={stroke}
              strokeWidth={1.8}
            />
          );
        }
        const d = `M ${x1} ${cy} C ${x1} ${cy + (height - cy) * 0.65}, ${x2} ${cy + (height - cy) * 0.35}, ${x2} ${height}`;
        return (
          <path
            key={idx}
            d={d}
            fill="none"
            stroke={stroke}
            strokeWidth={1.8}
          />
        );
      })}

      {/* Node dot (ring for merge commits, solid for regular commits) */}
      {commit.isMerge ? (
        <>
          <circle
            cx={nodeX}
            cy={cy}
            r={selected ? 5.2 : 4.5}
            fill="var(--mo-bg-canvas)"
            stroke={nodeColor}
            strokeWidth={2.2}
          />
          <circle cx={nodeX} cy={cy} r={1.8} fill={nodeColor} />
        </>
      ) : (
        <circle
          cx={nodeX}
          cy={cy}
          r={selected ? 4.8 : 3.8}
          fill={nodeColor}
          stroke={selected ? 'var(--mo-fg-primary)' : 'var(--mo-bg-canvas)'}
          strokeWidth={selected ? 1.8 : 1.2}
        />
      )}
    </svg>
  );
}
