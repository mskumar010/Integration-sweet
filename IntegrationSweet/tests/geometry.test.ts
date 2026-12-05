import { describe, it, expect } from 'vitest';
import {
  distance,
  parseSvgPathPoints,
  extractSegments,
  calculateBadgePlacement,
  offsetAlongNormal,
} from '../src/common/geometry';
import bpmnPaths from './fixtures/bpmn-paths.json';

describe('SVG Geometry & Badge Placement', () => {
  describe('distance', () => {
    it('computes euclidean distance between points accurately', () => {
      expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
      expect(distance({ x: 10, y: 20 }, { x: 10, y: 80 })).toBe(60);
    });
  });

  describe('parseSvgPathPoints & extractSegments', () => {
    it('parses absolute M and L commands and extracts segments', () => {
      const points = parseSvgPathPoints(bpmnPaths.simpleHorizontal);
      expect(points).toHaveLength(2);
      expect(points[0]).toEqual({ x: 100, y: 100 });
      expect(points[1]).toEqual({ x: 250, y: 100 });

      const segments = extractSegments(points);
      expect(segments).toHaveLength(1);
      expect(segments[0]?.length).toBe(150);
    });

    it('parses horizontal and vertical shorthand commands (H, V)', () => {
      const points = parseSvgPathPoints(bpmnPaths.complexBpmnFlow);
      expect(points).toHaveLength(4);
      expect(points[0]).toEqual({ x: 200, y: 150 });
      expect(points[1]).toEqual({ x: 260, y: 150 });
      expect(points[2]).toEqual({ x: 260, y: 300 });
      expect(points[3]).toEqual({ x: 450, y: 300 });
    });

    it('parses cubic and quadratic Bezier curves (C, c, Q, q)', () => {
      // Cubic bezier: M 100 100 C 150 100 150 200 200 200
      const cubicPoints = parseSvgPathPoints('M 100 100 C 150 100 150 200 200 200');
      expect(cubicPoints).toHaveLength(3);
      expect(cubicPoints[0]).toEqual({ x: 100, y: 100 });
      expect(cubicPoints[1]).toEqual({ x: 150, y: 150 }); // midpoint at t=0.5
      expect(cubicPoints[2]).toEqual({ x: 200, y: 200 });

      // Quadratic bezier: M 0 0 Q 50 100 100 0
      const quadPoints = parseSvgPathPoints('M 0 0 Q 50 100 100 0');
      expect(quadPoints).toHaveLength(3);
      expect(quadPoints[0]).toEqual({ x: 0, y: 0 });
      expect(quadPoints[1]).toEqual({ x: 50, y: 50 }); // midpoint at t=0.5
      expect(quadPoints[2]).toEqual({ x: 100, y: 0 });
    });

    it('parses SVG elliptical arcs (A, a) accurately', () => {
      // Absolute arc: M 100 100 A 5 5 0 0 1 200 200
      const absArcPoints = parseSvgPathPoints('M 100 100 A 5 5 0 0 1 200 200');
      expect(absArcPoints).toHaveLength(3);
      expect(absArcPoints[0]).toEqual({ x: 100, y: 100 });
      expect(absArcPoints[1]).toEqual({ x: 150, y: 150 });
      expect(absArcPoints[2]).toEqual({ x: 200, y: 200 });

      // Relative arc followed by vertical line: M 100 100 a 5 5 0 0 1 5 5 v 50
      const relArcPoints = parseSvgPathPoints('M 100 100 a 5 5 0 0 1 5 5 v 50');
      expect(relArcPoints).toHaveLength(4);
      expect(relArcPoints[0]).toEqual({ x: 100, y: 100 });
      expect(relArcPoints[1]).toEqual({ x: 102.5, y: 102.5 });
      expect(relArcPoints[2]).toEqual({ x: 105, y: 105 });
      expect(relArcPoints[3]).toEqual({ x: 105, y: 155 });
    });

    it('returns empty array on invalid input', () => {
      expect(parseSvgPathPoints('')).toEqual([]);
    });
  });

  describe('calculateBadgePlacement', () => {
    it('places badge at midpoint of simple horizontal sequence flow', () => {
      const placement = calculateBadgePlacement(bpmnPaths.simpleHorizontal);
      expect(placement).not.toBeNull();
      expect(placement!.segmentLength).toBe(150);
      expect(placement!.point).toEqual({ x: 175, y: 100 });
      expect(placement!.normal.x).toBeCloseTo(0);
      expect(placement!.normal.y).toBeCloseTo(1);
    });

    it('avoids orthogonal elbows by selecting the longest segment', () => {
      // Orthogonal path: (100,100) -> (120,100) [len=20] -> (120,220) [len=120] -> (250,220) [len=130]
      const placement = calculateBadgePlacement(bpmnPaths.orthogonalElbow);
      expect(placement).not.toBeNull();

      // Longest segment is from (120,220) to (250,220) with length 130
      expect(placement!.segmentLength).toBe(130);
      expect(placement!.point).toEqual({ x: 185, y: 220 });
      expect(placement!.segmentIndex).toBe(2);
    });

    it('handles complex BPMN flow with multiple segments', () => {
      // M 200 150 H 260 [len=60] V 300 [len=150] H 450 [len=190]
      const placement = calculateBadgePlacement(bpmnPaths.complexBpmnFlow);
      expect(placement).not.toBeNull();

      // Longest segment is H 450 (len=190) from (260,300) to (450,300)
      expect(placement!.segmentLength).toBe(190);
      expect(placement!.point).toEqual({ x: 355, y: 300 });
    });

    it('places badge accurately along curved cubic Bezier flows', () => {
      const placement = calculateBadgePlacement('M 100 100 C 150 100 150 200 200 200', 40);
      expect(placement).not.toBeNull();
      expect(placement!.point).toBeDefined();
      expect(placement!.point.x).toBeGreaterThan(100);
      expect(placement!.point.x).toBeLessThan(200);
      expect(placement!.point.y).toBeGreaterThan(100);
      expect(placement!.point.y).toBeLessThan(200);
    });

    it('falls back safely when all segments are shorter than minLength threshold', () => {
      const placement = calculateBadgePlacement(bpmnPaths.shortSegmentsOnly, 40);
      expect(placement).not.toBeNull();
      expect(placement!.segmentLength).toBe(10);
      expect(placement!.point).toBeDefined();
    });

    it('returns null when path has no linear segments or is a sub-15px stub, preventing (0,0) placement', () => {
      expect(calculateBadgePlacement('')).toBeNull();
      expect(calculateBadgePlacement('M 0 0')).toBeNull();
      expect(calculateBadgePlacement('M 100 100 L 100 100')).toBeNull();
      expect(calculateBadgePlacement('M 100 100 L 102 100')).toBeNull();
    });
  });

  describe('offsetAlongNormal', () => {
    it('displaces point 16px along the normal vector', () => {
      const point = { x: 100, y: 100 };
      const normal = { x: 0, y: 1 }; // Vertical displacement down
      const offset = offsetAlongNormal(point, normal, 16);

      expect(offset).toEqual({ x: 100, y: 116 });
    });

    it('calculates offset for diagonal normal correctly', () => {
      const point = { x: 50, y: 50 };
      // Normal for 45 degree line: (-sqrt(0.5), sqrt(0.5))
      const normal = { x: -0.7071, y: 0.7071 };
      const offset = offsetAlongNormal(point, normal, 10);

      expect(offset.x).toBeCloseTo(42.93, 1);
      expect(offset.y).toBeCloseTo(57.07, 1);
    });
  });
});
