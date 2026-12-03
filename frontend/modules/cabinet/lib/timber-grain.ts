"use client";

import { useEffect, useState } from "react";
import { practiceApi } from "@/modules/practice/lib/api";

export type CatalogueBoard = {
  grain: boolean;
  allowTurn: boolean;
  cutAndEdge: boolean;
  family: string;
};

/** Grain and cut-and-edge flags for the products on the open jobcard. */
export function useCatalogueBoards(productIds: Array<number | null | undefined>): Record<string, CatalogueBoard> {
  const key = Array.from(new Set(productIds.filter((id): id is number => id != null && id > 0)))
    .sort((a, b) => a - b)
    .join(",");
  const [boards, setBoards] = useState<Record<string, CatalogueBoard>>({});

  useEffect(() => {
    const ids = key ? key.split(",").map(Number) : [];
    if (ids.length === 0) {
      setBoards({});
      return;
    }
    let cancelled = false;
    void Promise.all(
      ids.map(async (id) => {
        try {
          const product = await practiceApi.products.get(id);
          const family = product.family || "";
          const sheetFamily = family === "timber" || family === "square_meter";
          const grain = sheetFamily && Boolean(product.has_grain);
          return [
            String(id),
            {
              grain,
              allowTurn: sheetFamily ? product.allow_turn !== false && !grain : true,
              cutAndEdge: Boolean(product.cut_and_edge),
              family,
            },
          ] as const;
        } catch {
          return [String(id), { grain: false, allowTurn: true, cutAndEdge: false, family: "" }] as const;
        }
      })
    ).then((pairs) => {
      if (cancelled) return;
      const next: Record<string, CatalogueBoard> = {};
      for (const [id, value] of pairs) next[id] = value;
      setBoards(next);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return boards;
}
