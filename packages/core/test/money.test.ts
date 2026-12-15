import { describe, expect, it } from "vitest";
import { addMoney, formatMoney, money, moneyToNumber, multiplyMoney, subMoney } from "../src/money.js";

describe("money", () => {
  it("rounds half away from zero", () => {
    expect(money(1.005, "USD").minor).toBe(101);
    expect(money(-1.005, "USD").minor).toBe(-101);
    expect(money(1.004, "USD").minor).toBe(100);
  });

  it("adds and subtracts without drift", () => {
    let total = money(0, "USD");
    for (let i = 0; i < 1000; i++) total = addMoney(total, money(0.1, "USD"));
    expect(total.minor).toBe(10_000);
    expect(subMoney(total, money(0.1, "USD")).minor).toBe(9_990);
  });

  it("multiplies by a factor and rounds once", () => {
    expect(multiplyMoney(money(10, "USD"), 0.333).minor).toBe(333);
    expect(multiplyMoney(money(80_000, "USD"), 0.5).minor).toBe(4_000_000);
  });

  it("refuses to mix currencies", () => {
    expect(() => addMoney(money(1, "USD"), money(1, "EUR"))).toThrow(/currency mismatch/);
  });

  it("validates inputs", () => {
    expect(() => money(1, "usd")).toThrow(/ISO 4217/);
    expect(() => money(Number.NaN, "USD")).toThrow(/finite/);
    expect(() => multiplyMoney(money(1, "USD"), Number.POSITIVE_INFINITY)).toThrow(/finite/);
  });

  it("formats and converts", () => {
    expect(formatMoney(money(1234.5, "USD"))).toBe("1234.50 USD");
    expect(moneyToNumber(money(1234.56, "USD"))).toBeCloseTo(1234.56, 9);
  });
});
