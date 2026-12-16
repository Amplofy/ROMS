/**
 * Forecast: what the next N days look like if the plant keeps doing what it has
 * been doing. Every input comes from posted plant runs and the latest posted dip
 * per tank, so there is nothing to configure and nothing to drift.
 */

import type { FastifyInstance } from "fastify";
import { forecastPlant, type ObservedRun, type PlantRunResult } from "@roms/core/plant";
import { all, one } from "../db.ts";
import { requireSession } from "../auth.ts";
import { orgToday } from "../clock.ts";
import { shiftDays } from "@roms/core";

interface RunRow {
  run_date: string;
  intake_m3: number;
  hours: number;
  result_json: string;
}

function toObserved(row: RunRow): ObservedRun {
  const result = JSON.parse(row.result_json) as PlantRunResult;
  return {
    intakeM3: row.intake_m3,
    hours: row.hours,
    blendApi: result.diet.api,
    blendSulphurPct: result.diet.sulphurPct,
    products: result.products.map((product) => ({
      productId: product.productId,
      name: product.name,
      volumeM3: product.volume15M3,
      massKg: product.massKg,
    })),
  };
}

function whole(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

export async function registerForecast(app: FastifyInstance) {
  app.get<{ Querystring: { days?: string; rateM3?: string; windowDays?: string } }>(
    "/api/forecast",
    async (req, reply) => {
      const session = requireSession(req, reply);
      if (!session) return;

      const days = whole(req.query.days, 30, 1, 365);
      const windowDays = whole(req.query.windowDays, 90, 1, 365);
      const rate = Number(req.query.rateM3);
      const rateM3PerDay = Number.isFinite(rate) && rate > 0 ? rate : undefined;

      const today = orgToday(session.orgId);
      const rows = all<RunRow>(
        `SELECT run_date, intake_m3, hours, result_json FROM plant_runs
          WHERE org_id = ? AND status = 'posted' AND run_date >= ?
          ORDER BY run_date DESC`,
        session.orgId,
        shiftDays(today, -windowDays),
      );

      const windowRuns = rows.map(toObserved);
      const recentCutoff = shiftDays(today, -30);
      const recentRuns = rows.filter((row) => row.run_date >= recentCutoff).map(toObserved);

      const observed = forecastPlant({ runs: windowRuns, days: 1 });
      const recent = forecastPlant({ runs: recentRuns, days: 1 });
      const projection = forecastPlant({ runs: windowRuns, days, rateM3PerDay });

      const crudeTanks = all<{ id: string; code: string; name: string; capacity_l: number }>(
        `SELECT id, code, name, capacity_l FROM units
          WHERE org_id = ? AND kind = 'tank' AND active = 1 AND product_group = 'CRUDE'
          ORDER BY code`,
        session.orgId,
      );
      let crudeStockM3 = 0;
      let crudeCapacityM3 = 0;
      for (const tank of crudeTanks) {
        crudeCapacityM3 += tank.capacity_l / 1000;
        const last = one<{ after_product_l: number }>(
          `SELECT after_product_l FROM dips
            WHERE unit_id = ? AND status = 'posted'
            ORDER BY business_date DESC, created_at DESC LIMIT 1`,
          tank.id,
        );
        if (last) crudeStockM3 += last.after_product_l / 1000;
      }

      const projectedRate = projection?.rateM3PerDay ?? 0;

      return {
        days,
        windowDays,
        runs: {
          count: rows.length,
          from: rows.at(-1)?.run_date ?? null,
          to: rows[0]?.run_date ?? null,
        },
        observed,
        recent,
        projection,
        cover: {
          crudeStockM3,
          crudeCapacityM3,
          fillPct: crudeCapacityM3 > 0 ? (crudeStockM3 / crudeCapacityM3) * 100 : 0,
          daysOfCover: projectedRate > 0 ? crudeStockM3 / projectedRate : null,
        },
      };
    },
  );
}
