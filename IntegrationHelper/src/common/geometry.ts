/**
 * Geometry calculations for SVG sequence flows and badge placement.
 * Selects the longest straight segment (>= 40px) to avoid orthogonal elbows
 * and provides normal displacement vectors to prevent label collision.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Segment {
  start: Point;
  end: Point;
  length: number;
  unitNormal: Point;
}

export interface BadgePlacement {
  point: Point;
  normal: Point;
  segmentLength: number;
  segmentIndex: number;
}

export interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes Euclidean distance between two 2D points.
 */
export function distance(p1: Point, p2: Point): number {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

/**
 * Parses SVG path `d` string into a sequence of connected points.
 * Supports absolute (M, L, H, V, Z) and relative (m, l, h, v, z) commands.
 */
export function parseSvgPathPoints(d: string): Point[] {
  if (!d || typeof d !== 'string') return [];

  const points: Point[] = [];
  let current: Point = { x: 0, y: 0 };
  let startPoint: Point = { x: 0, y: 0 };

  // Match commands and their numbers
  const commandRegex = /([a-df-z])([^a-df-z]*)/gi;
  let match: RegExpExecArray | null;

  while ((match = commandRegex.exec(d)) !== null) {
    const cmd = match[1] ?? '';
    const argsStr = match[2]?.trim() ?? '';
    const numRegex = /[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g;
    const nums: number[] = [];
    let numMatch: RegExpExecArray | null;
    while ((numMatch = numRegex.exec(argsStr)) !== null) {
      const n = parseFloat(numMatch[0]);
      if (!Number.isNaN(n)) nums.push(n);
    }

    switch (cmd) {
      case 'M': {
        for (let i = 0; i < nums.length; i += 2) {
          const x = nums[i] ?? current.x;
          const y = nums[i + 1] ?? current.y;
          current = { x, y };
          if (i === 0) startPoint = { ...current };
          points.push({ ...current });
        }
        break;
      }
      case 'm': {
        for (let i = 0; i < nums.length; i += 2) {
          const x = current.x + (nums[i] ?? 0);
          const y = current.y + (nums[i + 1] ?? 0);
          current = { x, y };
          if (i === 0) startPoint = { ...current };
          points.push({ ...current });
        }
        break;
      }
      case 'L': {
        for (let i = 0; i < nums.length; i += 2) {
          const x = nums[i] ?? current.x;
          const y = nums[i + 1] ?? current.y;
          current = { x, y };
          points.push({ ...current });
        }
        break;
      }
      case 'l': {
        for (let i = 0; i < nums.length; i += 2) {
          const x = current.x + (nums[i] ?? 0);
          const y = current.y + (nums[i + 1] ?? 0);
          current = { x, y };
          points.push({ ...current });
        }
        break;
      }
      case 'H': {
        for (const x of nums) {
          current = { x, y: current.y };
          points.push({ ...current });
        }
        break;
      }
      case 'h': {
        for (const dx of nums) {
          current = { x: current.x + dx, y: current.y };
          points.push({ ...current });
        }
        break;
      }
      case 'V': {
        for (const y of nums) {
          current = { x: current.x, y };
          points.push({ ...current });
        }
        break;
      }
      case 'v': {
        for (const dy of nums) {
          current = { x: current.x, y: current.y + dy };
          points.push({ ...current });
        }
        break;
      }
      case 'C': {
        for (let i = 0; i < nums.length; i += 6) {
          const x1 = nums[i] ?? current.x;
          const y1 = nums[i + 1] ?? current.y;
          const x2 = nums[i + 2] ?? current.x;
          const y2 = nums[i + 3] ?? current.y;
          const x = nums[i + 4] ?? current.x;
          const y = nums[i + 5] ?? current.y;
          // Midpoint on cubic curve at t = 0.5
          const midX = 0.125 * current.x + 0.375 * x1 + 0.375 * x2 + 0.125 * x;
          const midY = 0.125 * current.y + 0.375 * y1 + 0.375 * y2 + 0.125 * y;
          points.push({ x: midX, y: midY });
          current = { x, y };
          points.push({ ...current });
        }
        break;
      }
      case 'c': {
        for (let i = 0; i < nums.length; i += 6) {
          const x1 = current.x + (nums[i] ?? 0);
          const y1 = current.y + (nums[i + 1] ?? 0);
          const x2 = current.x + (nums[i + 2] ?? 0);
          const y2 = current.y + (nums[i + 3] ?? 0);
          const x = current.x + (nums[i + 4] ?? 0);
          const y = current.y + (nums[i + 5] ?? 0);
          const midX = 0.125 * current.x + 0.375 * x1 + 0.375 * x2 + 0.125 * x;
          const midY = 0.125 * current.y + 0.375 * y1 + 0.375 * y2 + 0.125 * y;
          points.push({ x: midX, y: midY });
          current = { x, y };
          points.push({ ...current });
        }
        break;
      }
      case 'S':
      case 'Q': {
        for (let i = 0; i < nums.length; i += 4) {
          const x1 = nums[i] ?? current.x;
          const y1 = nums[i + 1] ?? current.y;
          const x = nums[i + 2] ?? current.x;
          const y = nums[i + 3] ?? current.y;
          const midX = 0.25 * current.x + 0.5 * x1 + 0.25 * x;
          const midY = 0.25 * current.y + 0.5 * y1 + 0.25 * y;
          points.push({ x: midX, y: midY });
          current = { x, y };
          points.push({ ...current });
        }
        break;
      }
      case 's':
      case 'q': {
        for (let i = 0; i < nums.length; i += 4) {
          const x1 = current.x + (nums[i] ?? 0);
          const y1 = current.y + (nums[i + 1] ?? 0);
          const x = current.x + (nums[i + 2] ?? 0);
          const y = current.y + (nums[i + 3] ?? 0);
          const midX = 0.25 * current.x + 0.5 * x1 + 0.25 * x;
          const midY = 0.25 * current.y + 0.5 * y1 + 0.25 * y;
          points.push({ x: midX, y: midY });
          current = { x, y };
          points.push({ ...current });
        }
        break;
      }
      case 'T': {
        for (let i = 0; i < nums.length; i += 2) {
          const x = nums[i] ?? current.x;
          const y = nums[i + 1] ?? current.y;
          current = { x, y };
          points.push({ ...current });
        }
        break;
      }
      case 't': {
        for (let i = 0; i < nums.length; i += 2) {
          const x = current.x + (nums[i] ?? 0);
          const y = current.y + (nums[i + 1] ?? 0);
          current = { x, y };
          points.push({ ...current });
        }
        break;
      }
      case 'A': {
        for (let i = 0; i < nums.length; i += 7) {
          const x = nums[i + 5] ?? current.x;
          const y = nums[i + 6] ?? current.y;
          const midX = (current.x + x) / 2;
          const midY = (current.y + y) / 2;
          points.push({ x: midX, y: midY });
          current = { x, y };
          points.push({ ...current });
        }
        break;
      }
      case 'a': {
        for (let i = 0; i < nums.length; i += 7) {
          const x = current.x + (nums[i + 5] ?? 0);
          const y = current.y + (nums[i + 6] ?? 0);
          const midX = (current.x + x) / 2;
          const midY = (current.y + y) / 2;
          points.push({ x: midX, y: midY });
          current = { x, y };
          points.push({ ...current });
        }
        break;
      }
      case 'Z':
      case 'z': {
        current = { ...startPoint };
        points.push({ ...current });
        break;
      }
    }
  }

  return points;
}

/**
 * Extracts straight linear segments from parsed points.
 */
export function extractSegments(points: Point[]): Segment[] {
  const segments: Segment[] = [];
  if (points.length < 2) return segments;

  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i];
    const end = points[i + 1];
    if (!start || !end) continue;

    const len = distance(start, end);
    if (len === 0) continue;

    const dx = (end.x - start.x) / len;
    const dy = (end.y - start.y) / len;

    // Perpendicular unit normal vector: (-dy, dx)
    const unitNormal: Point = { x: -dy, y: dx };

    segments.push({
      start,
      end,
      length: len,
      unitNormal,
    });
  }

  return segments;
}

function boxesOverlap(a: RectBox, b: RectBox): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

/**
 * Computes optimal badge placement on an SVG path:
 * 1. Prefers the longest straight segment with length >= minLength (default 40px);
 *    falls back to the longest segment overall if none exceeds minLength.
 * 2. Places the badge at the segment midpoint.
 * 3. If obstacleBoxes (e.g. .sequenceFlowLabel) overlap the badge footprint,
 *    displaces along the segment normal (+16px / -16px / +24px) to clear labels.
 */
export function calculateBadgePlacement(
  d: string,
  minLength = 40,
  obstacleBoxes: RectBox[] = []
): BadgePlacement | null {
  const points = parseSvgPathPoints(d);
  const segments = extractSegments(points);

  if (segments.length === 0) {
    return null;
  }

  const totalLength = segments.reduce((sum, s) => sum + s.length, 0);
  if (totalLength < 15) {
    return null;
  }

  // Prefer longest segment meeting minLength threshold; fall back to longest segment overall
  let longestIdx = -1;
  let maxLen = -1;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg && seg.length >= minLength && seg.length > maxLen) {
      maxLen = seg.length;
      longestIdx = i;
    }
  }

  if (longestIdx === -1) {
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg && seg.length > maxLen) {
        maxLen = seg.length;
        longestIdx = i;
      }
    }
  }

  const bestSegment = segments[longestIdx]!;
  const midpoint: Point = {
    x: (bestSegment.start.x + bestSegment.end.x) / 2,
    y: (bestSegment.start.y + bestSegment.end.y) / 2,
  };

  let chosenPoint = midpoint;
  if (obstacleBoxes.length > 0) {
    const badgeBoxAt = (pt: Point): RectBox => ({
      x: pt.x - 16,
      y: pt.y - 11,
      width: 32,
      height: 22,
    });
    const hitsAny = (pt: Point): boolean => {
      const box = badgeBoxAt(pt);
      return obstacleBoxes.some((obs) => boxesOverlap(box, obs));
    };

    if (hitsAny(midpoint)) {
      const candidates = [
        offsetAlongNormal(midpoint, bestSegment.unitNormal, 16),
        offsetAlongNormal(midpoint, bestSegment.unitNormal, -16),
        offsetAlongNormal(midpoint, bestSegment.unitNormal, 26),
        offsetAlongNormal(midpoint, bestSegment.unitNormal, -26),
      ];
      const clear = candidates.find((c) => !hitsAny(c));
      if (clear) {
        chosenPoint = clear;
      }
    }
  }

  return {
    point: chosenPoint,
    normal: bestSegment.unitNormal,
    segmentLength: bestSegment.length,
    segmentIndex: longestIdx,
  };
}

/**
 * Displaces a point along its normal vector by a specified pixel distance
 * (e.g. to clear a sequence flow label).
 */
export function offsetAlongNormal(point: Point, normal: Point, distancePx = 16): Point {
  return {
    x: Math.round((point.x + normal.x * distancePx) * 100) / 100,
    y: Math.round((point.y + normal.y * distancePx) * 100) / 100,
  };
}
