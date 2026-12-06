import { describe, it, expect } from "vitest";
import { ease, chase, cubicBezier, rippleStarts, buildLength, flightLength, flightLift, traceLength, motionScale, arrivalLands, T } from "@/lib/graphMotion";

describe("the site map's motion", () => {
  it("every curve starts at 0, ends at 1, only goes forward and never overshoots", () => {
    for (const [name, f] of Object.entries(ease)) {
      expect(f(0), name).toBeCloseTo(0, 6);
      expect(f(1), name).toBeCloseTo(1, 6);
      let prev = -1, max = 0;
      for (let i = 0; i <= 400; i++) {
        const v = f(i / 400);
        expect(v, `${name} at ${i / 400}`).toBeGreaterThanOrEqual(prev - 1e-6);
        prev = v; max = Math.max(max, v);
      }
      expect(max, name).toBeLessThanOrEqual(1.0001);
    }
  });

  it("matches a CSS cubic-bezier at its middle", () => {
    const linear = cubicBezier(0.25, 0.25, 0.75, 0.75);
    expect(linear(0.5)).toBeCloseTo(0.5, 4);
    expect(ease.fluid(0.5)).toBeGreaterThan(0.85);
    expect(ease.accel(0.5)).toBeLessThan(0.35);
  });

  it("chases a target at the same pace whatever the frame rate", () => {
    let a = 0, b = 0;
    for (let i = 0; i < 6; i++) a += (1 - a) * chase(16.7, 80);
    for (let i = 0; i < 3; i++) b += (1 - b) * chase(33.4, 80);
    expect(a).toBeCloseTo(b, 6);
  });

  it("keeps what starts by itself under 4.5 s: entrance, then at most 12 ripples", () => {
    const land = buildLength(4);
    const starts = rippleStarts(40);
    expect(starts).toHaveLength(T.RIPPLE_MAX);
    expect(land + starts[starts.length - 1] + T.RIPPLE).toBeLessThanOrEqual(4500);
    expect(rippleStarts(0)).toHaveLength(0);
  });

  it("lands every arrival of the team's work within 4.5 s, in order", () => {
    expect(arrivalLands(0)).toBe(T.ARRIVE_AT + T.ARRIVE);
    expect(arrivalLands(1)).toBeGreaterThan(arrivalLands(0));
    expect(arrivalLands(100)).toBe(arrivalLands(T.ARRIVE_MAX - 1));
    expect(arrivalLands(T.ARRIVE_MAX - 1)).toBeLessThanOrEqual(4500);
  });

  it("flies for 500 to 1,000 ms, rising only on a far jump", () => {
    expect(flightLength(1000, 1000, 0)).toBe(500);
    expect(flightLength(2000, 250, 2)).toBe(1000);
    expect(flightLift(0.5)).toBe(0);
    expect(flightLift(2)).toBeGreaterThan(0);
    expect(flightLift(9)).toBeLessThanOrEqual(0.3);
  });

  it("pulses down a branch in 450 to 900 ms", () => {
    expect(traceLength(1)).toBe(450);
    expect(traceLength(4)).toBe(640);
    expect(traceLength(20)).toBe(900);
  });

  it("slows down 4x for a frame review", () => {
    expect(motionScale("?mapmotion=slow")).toBe(4);
    expect(motionScale("?x=1&mapmotion=slow")).toBe(4);
    expect(motionScale("?mapmotion=fast")).toBe(1);
  });
});
