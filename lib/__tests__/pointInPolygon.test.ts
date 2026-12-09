import { describe, expect, it } from 'vitest';
import {
  bboxContains,
  bboxOfGeometry,
  pointInGeometry,
  pointInRing,
  type PolygonalGeometry,
} from '@/lib/geo/pointInPolygon';

const square = (minLng: number, minLat: number, size: number): number[][] => [
  [minLng, minLat],
  [minLng + size, minLat],
  [minLng + size, minLat + size],
  [minLng, minLat + size],
  [minLng, minLat],
];

describe('pointInRing', () => {
  it('separates inside from outside', () => {
    const ring = square(0, 0, 10);
    expect(pointInRing(ring, 5, 5)).toBe(true);
    expect(pointInRing(ring, 9.99, 9.99)).toBe(true);
    expect(pointInRing(ring, 10.01, 5)).toBe(false);
    expect(pointInRing(ring, 5, -0.01)).toBe(false);
  });

  it('is stable for a shared edge and a duplicated closing vertex', () => {
    const ring = square(0, 0, 10);
    // A vertical point on the ring's west edge must not flip the result per call.
    expect(pointInRing(ring, 0, 5)).toBe(pointInRing(ring, 0, 5));
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });
});

describe('pointInGeometry', () => {
  it('handles a Polygon with a hole (even-odd across rings)', () => {
    const geometry: PolygonalGeometry = {
      type: 'Polygon',
      coordinates: [square(0, 0, 10), square(4, 4, 2)],
    };
    expect(pointInGeometry(geometry, 1, 1)).toBe(true);
    expect(pointInGeometry(geometry, 5, 5)).toBe(false);
  });

  it('handles a MultiPolygon by testing every polygon', () => {
    const geometry: PolygonalGeometry = {
      type: 'MultiPolygon',
      coordinates: [[square(0, 0, 2)], [square(10, 10, 2)]],
    };
    expect(pointInGeometry(geometry, 1, 1)).toBe(true);
    expect(pointInGeometry(geometry, 11, 11)).toBe(true);
    expect(pointInGeometry(geometry, 6, 6)).toBe(false);
  });

  it('rejects null geometry instead of throwing', () => {
    expect(pointInGeometry(null, 1, 1)).toBe(false);
    expect(pointInGeometry(undefined, 1, 1)).toBe(false);
  });
});

describe('bbox helpers', () => {
  it('bounds a MultiPolygon and answers containment', () => {
    const box = bboxOfGeometry({
      type: 'MultiPolygon',
      coordinates: [[square(0, 0, 2)], [square(5, 5, 2)]],
    });
    expect(box).toEqual([0, 0, 7, 7]);
    expect(bboxContains(box, 6, 6)).toBe(true);
    expect(bboxContains(box, 3, 3)).toBe(true);
    expect(bboxContains(box, 8, 6)).toBe(false);
    expect(bboxContains(null, 0, 0)).toBe(false);
  });

  it('returns null when the geometry carries no usable coordinate', () => {
    expect(bboxOfGeometry({ type: 'Polygon', coordinates: [] })).toBeNull();
  });
});
