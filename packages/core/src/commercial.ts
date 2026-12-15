/**
 * Commercial: index-linked price formulas, contracts, and delivery invoicing.
 */

import { money, multiplyMoney, type Money } from "./money.js";
import { convertVolume } from "./units.js";

export type PriceFormula =
  | { readonly kind: "fixed"; readonly pricePerBbl: number }
  | { readonly kind: "index"; readonly index: string; readonly premiumPerBbl: number; readonly quoteDate?: string }
  | {
      readonly kind: "indexAverage";
      readonly index: string;
      readonly premiumPerBbl: number;
      readonly days: number;
    };

export interface Quote {
  readonly index: string;
  readonly date: string;
  readonly pricePerBbl: number;
}

const DAY_MS = 86_400_000;

export function evaluatePrice(
  formula: PriceFormula,
  quotes: readonly Quote[],
  deliveryDate: string,
): number {
  switch (formula.kind) {
    case "fixed":
      return formula.pricePerBbl;

    case "index": {
      const date = formula.quoteDate ?? deliveryDate;
      const quote = quotes.find((q) => q.index === formula.index && q.date === date);
      if (!quote) throw new Error(`no ${formula.index} quote published for ${date}`);
      return quote.pricePerBbl + formula.premiumPerBbl;
    }

    case "indexAverage": {
      if (!Number.isInteger(formula.days) || formula.days <= 0) {
        throw new Error(`average window must be a positive whole number of days, got ${formula.days}`);
      }
      const end = Date.parse(deliveryDate);
      const start = end - formula.days * DAY_MS;
      const window = quotes.filter((q) => {
        const at = Date.parse(q.date);
        return q.index === formula.index && at >= start && at <= end;
      });
      if (window.length === 0) {
        throw new Error(`no ${formula.index} quotes in the ${formula.days}-day window ending ${deliveryDate}`);
      }
      const average = window.reduce((sum, q) => sum + q.pricePerBbl, 0) / window.length;
      return average + formula.premiumPerBbl;
    }
  }
}

export type Incoterm = "EXW" | "FCA" | "FOB" | "CFR" | "CIF" | "DAP";

export interface Contract {
  readonly id: string;
  readonly type: "purchase" | "sale";
  readonly counterpartyId: string;
  readonly materialId: string;
  /** Contracted volume at 15 °C, m³. */
  readonly volume15M3: number;
  readonly pricing: PriceFormula;
  readonly incoterm: Incoterm;
  readonly currency: string;
  /** Permitted delivery variance, percent. */
  readonly tolerancePct: number;
}

export interface DeliveryInvoice {
  readonly contractId: string;
  readonly volume15M3: number;
  readonly volumeBbl: number;
  readonly pricePerBbl: number;
  readonly amount: Money;
  readonly variancePct: number;
  readonly withinTolerance: boolean;
}

export function invoiceDelivery(
  contract: Contract,
  deliveredVolume15M3: number,
  quotes: readonly Quote[],
  deliveryDate: string,
): DeliveryInvoice {
  if (deliveredVolume15M3 <= 0) throw new Error("delivered volume must be positive");
  const volumeBbl = convertVolume(deliveredVolume15M3, "m3", "bbl");
  const pricePerBbl = evaluatePrice(contract.pricing, quotes, deliveryDate);
  const variancePct = ((deliveredVolume15M3 - contract.volume15M3) / contract.volume15M3) * 100;

  return {
    contractId: contract.id,
    volume15M3: deliveredVolume15M3,
    volumeBbl,
    pricePerBbl,
    amount: money(volumeBbl * pricePerBbl, contract.currency),
    variancePct,
    withinTolerance: Math.abs(variancePct) <= contract.tolerancePct,
  };
}

/** Pro-rata interim invoice for a share of the contracted volume (e.g. monthly lifting). */
export function proRateInvoice(invoice: DeliveryInvoice, share: number): Money {
  if (share < 0 || share > 1) throw new Error(`share must be between 0 and 1, got ${share}`);
  return multiplyMoney(invoice.amount, share);
}
